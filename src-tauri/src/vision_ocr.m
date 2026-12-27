// Apple Vision text recognition bridge. The editor's JavaScript never
// talks to Vision directly: Rust calls this C ABI and returns JSON.
#import <Foundation/Foundation.h>
#import <Vision/Vision.h>
#import <ImageIO/ImageIO.h>
#import <NaturalLanguage/NaturalLanguage.h>

#include <stdlib.h>
#include <string.h>

static char *deer_dup(NSString *value) {
    const char *utf8 = value.UTF8String;
    if (!utf8) utf8 = "";
    return strdup(utf8);
}

static void deer_set_error(char **out, NSString *message) {
    if (out) *out = deer_dup(message ?: @"Unknown Vision error");
}

// Returns 0 on success. out_json / out_error must be released with
// deerworks_vision_free_result. languages_json is a JSON array of BCP-47
// language identifiers; NULL uses English + Simplified Chinese.
int deerworks_vision_recognize_text(
    const unsigned char *bytes,
    size_t length,
    const char *languages_json,
    char **out_json,
    char **out_error
) {
    if (out_json) *out_json = NULL;
    if (out_error) *out_error = NULL;
    if (!bytes || !length) {
        deer_set_error(out_error, @"The image is empty");
        return 1;
    }

    @autoreleasepool {
        @try {
            NSData *data = [NSData dataWithBytes:bytes length:length];
            CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
            if (!source) {
                deer_set_error(out_error, @"The image could not be decoded");
                return 1;
            }
            CGImageRef image = CGImageSourceCreateImageAtIndex(source, 0, NULL);
            CFRelease(source);
            if (!image) {
                deer_set_error(out_error, @"The image could not be decoded");
                return 1;
            }

            NSArray<NSString *> *languages = @[@"en-US", @"zh-Hans"];
            if (languages_json) {
                NSData *languageData = [NSData dataWithBytes:languages_json
                                                       length:strlen(languages_json)];
                NSError *jsonError = nil;
                id parsed = [NSJSONSerialization JSONObjectWithData:languageData options:0 error:&jsonError];
                if ([parsed isKindOfClass:[NSArray class]]) {
                    NSMutableArray<NSString *> *requested = [NSMutableArray array];
                    for (id value in (NSArray *)parsed) {
                        if ([value isKindOfClass:[NSString class]] && [(NSString *)value length]) {
                            [requested addObject:(NSString *)value];
                        }
                    }
                    if (requested.count) languages = requested;
                }
            }
            VNImageRequestHandler *handler = [[VNImageRequestHandler alloc]
                initWithCGImage:image
                     orientation:kCGImagePropertyOrientationUp
                         options:@{}];
            VNRecognizeTextRequest *(^makeRequest)(VNRequestTextRecognitionLevel) =
                ^VNRecognizeTextRequest *(VNRequestTextRecognitionLevel level) {
                VNRecognizeTextRequest *request = [[VNRecognizeTextRequest alloc] init];
                request.recognitionLevel = level;
                request.usesLanguageCorrection = YES;
                request.recognitionLanguages = languages;
                if (@available(macOS 13.0, *)) {
                    request.automaticallyDetectsLanguage = YES;
                }
                return request;
            };

            VNRecognizeTextRequest *request = makeRequest(VNRequestTextRecognitionLevelAccurate);
            NSError *accurateError = nil;
            BOOL ok = [handler performRequests:@[request] error:&accurateError];
            BOOL usedFastFallback = NO;
            if (!ok) {
                // The fast recognizer is a fallback for the accurate engine
                // failing its internal model setup. It only supports a
                // subset (Latin languages), so never silently drop a
                // requested Chinese/other script.
                VNRecognizeTextRequest *fastRequest = makeRequest(VNRequestTextRecognitionLevelFast);
                NSArray<NSString *> *fastLanguages = nil;
                if (@available(macOS 12.0, *)) {
                    fastLanguages = [fastRequest supportedRecognitionLanguagesAndReturnError:nil];
                }
                BOOL fastCoversRequested = YES;
                if (fastLanguages) {
                    for (NSString *language in languages) {
                        if (![fastLanguages containsObject:language]) {
                            fastCoversRequested = NO;
                            break;
                        }
                    }
                }
                if (!fastCoversRequested) {
                    NSString *accurateMessage = accurateError ? accurateError.localizedDescription
                                                               : @"accurate recognition failed";
                    NSString *message = [NSString stringWithFormat:
                        @"%@; the fallback recognizer does not support %@",
                        accurateMessage, [languages componentsJoinedByString:@", "]];
                    CFRelease(image);
                    deer_set_error(out_error, message);
                    return 1;
                }
                request = fastRequest;
                usedFastFallback = YES;
                NSError *fastError = nil;
                ok = [handler performRequests:@[request] error:&fastError];
                if (!ok) {
                    NSString *accurateMessage = accurateError ? accurateError.localizedDescription
                                                               : @"accurate recognition failed";
                    NSString *fastMessage = fastError ? fastError.localizedDescription
                                                       : @"fast recognition failed";
                    NSString *message = [NSString stringWithFormat:@"%@; fallback failed: %@",
                                         accurateMessage, fastMessage];
                    CFRelease(image);
                    deer_set_error(out_error, message);
                    return 1;
                }
            }
            CFRelease(image);

            NSMutableArray *observations = [NSMutableArray array];
            for (VNRecognizedTextObservation *observation in request.results) {
                NSArray<VNRecognizedText *> *candidates =
                    [observation topCandidates:3];
                VNRecognizedText *best = candidates.firstObject;
                if (!best) continue;
                NSString *recognizedText = best.string ?: @"";
                NSString *detectedLanguage = @"";
                double detectedLanguageConfidence = 0;
                if (recognizedText.length) {
                    // Vision exposes the recognized text but not the language
                    // that produced it. Run Apple's Natural Language recognizer
                    // on each line so callers can offer a language suggestion
                    // based on what is actually written in the image.
                    NLLanguageRecognizer *languageRecognizer =
                        [[NLLanguageRecognizer alloc] init];
                    [languageRecognizer processString:recognizedText];
                    if (languageRecognizer.dominantLanguage.length) {
                        detectedLanguage = languageRecognizer.dominantLanguage;
                        NSDictionary *hypotheses =
                            [languageRecognizer languageHypothesesWithMaximum:3];
                        detectedLanguageConfidence =
                            [hypotheses[detectedLanguage] doubleValue];
                    }
                }
                NSMutableArray *candidateRows = [NSMutableArray array];
                for (VNRecognizedText *candidate in candidates) {
                    [candidateRows addObject:@{
                        @"text": candidate.string ?: @"",
                        @"confidence": @(candidate.confidence)
                    }];
                }
                CGRect box = observation.boundingBox;
                [observations addObject:@{
                    @"text": recognizedText,
                    @"confidence": @(best.confidence),
                    @"language": detectedLanguage,
                    @"languageConfidence": @(detectedLanguageConfidence),
                    @"rect": @{
                        @"x": @(box.origin.x),
                        @"y": @(box.origin.y),
                        @"width": @(box.size.width),
                        @"height": @(box.size.height)
                    },
                    @"candidates": candidateRows
                }];
            }

            NSDictionary *result = @{
                @"observations": observations,
                @"languages": languages,
                @"recognitionLevel": usedFastFallback ? @"fast" : @"accurate"
            };
            NSError *serializationError = nil;
            NSData *json = [NSJSONSerialization dataWithJSONObject:result
                                                           options:0
                                                             error:&serializationError];
            if (!json) {
                deer_set_error(out_error, serializationError.localizedDescription
                    ?: @"Could not serialize Vision results");
                return 1;
            }
            NSString *jsonString = [[NSString alloc] initWithData:json
                                                         encoding:NSUTF8StringEncoding];
            if (out_json) *out_json = deer_dup(jsonString);
            return 0;
        } @catch (NSException *exception) {
            NSString *message = [NSString stringWithFormat:@"Vision failed: %@",
                                 exception.reason ?: exception.name];
            deer_set_error(out_error, message);
            return 1;
        }
    }
}

// Find rectangle candidates (device screens, frames, cards) in the whole
// image. Aspect filtering and nested rectangle selection happen in JS where
// the DeerWorks device registry is available.
int deerworks_vision_detect_rectangles(
    const unsigned char *bytes,
    size_t length,
    char **out_json,
    char **out_error
) {
    if (out_json) *out_json = NULL;
    if (out_error) *out_error = NULL;
    if (!bytes || !length) {
        deer_set_error(out_error, @"The image is empty");
        return 1;
    }

    @autoreleasepool {
        @try {
            NSData *data = [NSData dataWithBytes:bytes length:length];
            CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
            if (!source) {
                deer_set_error(out_error, @"The image could not be decoded");
                return 1;
            }
            CGImageRef image = CGImageSourceCreateImageAtIndex(source, 0, NULL);
            CFRelease(source);
            if (!image) {
                deer_set_error(out_error, @"The image could not be decoded");
                return 1;
            }

            VNDetectRectanglesRequest *request = [[VNDetectRectanglesRequest alloc] init];
            request.minimumAspectRatio = 0.2;
            request.maximumAspectRatio = 1.0;
            request.quadratureTolerance = 30;
            // Screens are major regions. Avoid spending time and surfacing
            // candidates for small cards, chips and UI rows.
            request.minimumSize = 0.12;
            request.minimumConfidence = 0.25;
            request.maximumObservations = 128;

            VNImageRequestHandler *handler = [[VNImageRequestHandler alloc]
                initWithCGImage:image
                     orientation:kCGImagePropertyOrientationUp
                         options:@{}];
            NSError *error = nil;
            BOOL ok = [handler performRequests:@[request] error:&error];
            CFRelease(image);
            if (!ok) {
                deer_set_error(out_error, error ? (error.localizedDescription
                    ?: @"Rectangle detection failed") : @"Rectangle detection failed");
                return 1;
            }

            NSMutableArray *rectangles = [NSMutableArray array];
            for (VNRectangleObservation *observation in request.results) {
                NSArray *points = @[
                    @{@"x": @(observation.topLeft.x), @"y": @(observation.topLeft.y)},
                    @{@"x": @(observation.topRight.x), @"y": @(observation.topRight.y)},
                    @{@"x": @(observation.bottomRight.x), @"y": @(observation.bottomRight.y)},
                    @{@"x": @(observation.bottomLeft.x), @"y": @(observation.bottomLeft.y)}
                ];
                [rectangles addObject:@{
                    @"confidence": @(observation.confidence),
                    @"points": points
                }];
            }
            NSDictionary *result = @{ @"rectangles": rectangles };
            NSError *serializationError = nil;
            NSData *json = [NSJSONSerialization dataWithJSONObject:result
                                                           options:0
                                                             error:&serializationError];
            if (!json) {
                deer_set_error(out_error, serializationError.localizedDescription
                    ?: @"Could not serialize rectangle results");
                return 1;
            }
            NSString *jsonString = [[NSString alloc] initWithData:json
                                                         encoding:NSUTF8StringEncoding];
            if (out_json) *out_json = deer_dup(jsonString);
            return 0;
        } @catch (NSException *exception) {
            NSString *message = [NSString stringWithFormat:@"Rectangle detection failed: %@",
                                 exception.reason ?: exception.name];
            deer_set_error(out_error, message);
            return 1;
        }
    }
}

void deerworks_vision_free_result(char *value) {
    if (value) free(value);
}
