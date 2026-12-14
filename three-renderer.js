// Three.js 3D Renderer for iPhone mockups

let threeRenderer = null;
let threeScene = null;
let threeCamera = null;
let phoneModel = null;
let phonePivot = null;  // Pivot group for rotation around screen center
let customScreenPlane = null;
let orbitControls = null;
let isThreeJSInitialized = false;
let phoneModelLoaded = false;
let phoneModelLoading = false;
let phoneModelLoadRetries = 0;
// Incremented for every model load; stale async callbacks must be ignored
// (e.g. an in-flight load finishing after the user switched devices, which
// otherwise leaves both models in the scene at different scales)
let phoneModelLoadId = 0;
// >1 renders the phone supersampled before compositing (used for exports)
let threeRenderSupersample = 1;

// Screen texture for the screenshot
let screenTexture = null;

// Store original model scale
let baseModelScale = 1;

// Store base position offset to keep model centered after screen alignment
let basePositionOffset = { x: 0, y: 0, z: 0 };

// Current device model type
let currentDeviceModel = 'iphone';

// Cache for loaded phone models (for rendering different devices in side previews)
let phoneModelCache = {};  // { deviceType: { model, pivot, screenPlane, baseScale, loaded } }

// Device-specific configurations
const deviceConfigs = {
    iphone: {
        modelPath: 'models/iphone-18-pro-max.glb',
        // OLED display mesh is 0.0729 x 0.1583 in model units, centered at
        // (0, 0.0067, -0.0034); the display faces -Z, so turn it to camera
        aspectRatio: 0.0729 / 0.1583,
        screenHeightFactor: 0.1583 / 4.3,
        screenOffset: { x: 0, y: 0.0067, z: -0.005 },
        cornerRadiusFactor: 0.15,
        modelRotation: { x: 0, y: 180, z: 0 },
        // The model bakes its Dynamic Island into the display image, which
        // our screenshot plane covers — paint it back on top. Coordinates
        // are normalized to the screen image.
        screenCutout: { shape: 'pill', cx: 0.5, cy: 0.037, w: 0.215, h: 0.036 },
        hiddenMaterials: []  // Sketchfab backdrop/floor grids, if any
    },
    samsung: {
        modelPath: 'models/samsung-galaxy-s25-ultra.glb',
        aspectRatio: 1440 / 3120,
        screenHeightFactor: 0.66,
        screenOffset: { x: 0, y: 0.0, z: 0.08},
        cornerRadiusFactor: 0.04,
        modelRotation: { x: 0, y: 0, z: 0 },
        // Punch-hole selfie camera baked into the model's display image
        screenCutout: { shape: 'circle', cx: 0.5, cy: 0.0153, w: 0.0455, h: 0.0455 }
    }
};

// Frame color presets per device (real device colors)
// Using var so it's accessible from app.js
var frameColorPresets = {
    iphone: [
        { id: 'natural', label: 'Natural Titanium', swatch: '#9d927f',
          materials: { 'frosted_glass': '#9d927f', 'metal_tint': '#9d927f', 'anodized_aluminum': '#5f5950', 'tinted_glass': '#221f1b', 'plastic_antena': '#221f1b' } },
        { id: 'blue', label: 'Blue Titanium', swatch: '#3d4d5c',
          materials: { 'frosted_glass': '#394d5f', 'metal_tint': '#394d5f', 'anodized_aluminum': '#3a4553', 'tinted_glass': '#1a1f24', 'plastic_antena': '#1a1f24' } },
        { id: 'white', label: 'White Titanium', swatch: '#e3ddd4',
          materials: { 'frosted_glass': '#e3ddd4', 'metal_tint': '#e3ddd4', 'anodized_aluminum': '#c4bdb4', 'tinted_glass': '#2a2825', 'plastic_antena': '#2a2825' } },
        { id: 'black', label: 'Black Titanium', swatch: '#3a3632',
          materials: { 'frosted_glass': '#3a3632', 'metal_tint': '#3a3632', 'anodized_aluminum': '#2a2725', 'tinted_glass': '#1a1918', 'plastic_antena': '#1a1918' } },
        { id: 'desert', label: 'Desert Titanium', swatch: '#c4a882',
          materials: { 'frosted_glass': '#c4a882', 'metal_tint': '#c4a882', 'anodized_aluminum': '#8a7560', 'tinted_glass': '#2a2218', 'plastic_antena': '#2a2218' } },
        { id: 'deep-purple', label: 'Deep Purple', swatch: '#5b4a6e',
          materials: { 'frosted_glass': '#5b4a6e', 'metal_tint': '#5b4a6e', 'anodized_aluminum': '#3d3348', 'tinted_glass': '#1e1825', 'plastic_antena': '#1e1825' } },
        { id: 'gold', label: 'Gold', swatch: '#e3c8a0',
          materials: { 'frosted_glass': '#e3c8a0', 'metal_tint': '#e3c8a0', 'anodized_aluminum': '#c9a96e', 'tinted_glass': '#2a2418', 'plastic_antena': '#2a2418' } },
        { id: 'red', label: 'Product Red', swatch: '#c1272d',
          materials: { 'frosted_glass': '#c1272d', 'metal_tint': '#c1272d', 'anodized_aluminum': '#8a1c20', 'tinted_glass': '#1a0a0a', 'plastic_antena': '#1a0a0a' } },
    ],
    samsung: [
        { id: 'gray', label: 'Titanium Gray', swatch: '#8a8a8a',
          materials: { back_glass: '#4c4c4c', frame: '#cdcdcd', antenna: '#707070' } },
        { id: 'black', label: 'Titanium Black', swatch: '#2a2a2a',
          materials: { back_glass: '#1a1a1a', frame: '#3a3a3a', antenna: '#2a2a2a' } },
        { id: 'silverblue', label: 'Titanium Silverblue', swatch: '#a8b8c8',
          materials: { back_glass: '#8a9eb0', frame: '#b8c8d4', antenna: '#7a8ea0' } },
        { id: 'whitesilver', label: 'Titanium Whitesilver', swatch: '#e8e4df',
          materials: { back_glass: '#d8d4cf', frame: '#e8e4df', antenna: '#c0bcb7' } },
        { id: 'pinkgold', label: 'Titanium Pinkgold', swatch: '#d4a89a',
          materials: { back_glass: '#c89888', frame: '#d4b0a0', antenna: '#b08878' } },
        { id: 'jadegreen', label: 'Titanium Jadegreen', swatch: '#9aaa9c',
          materials: { back_glass: '#7a9a7c', frame: '#a8b8aa', antenna: '#6a8a6c' } },
        { id: 'jetblack', label: 'Titanium Jetblack', swatch: '#404040',
          materials: { back_glass: '#2a2a2a', frame: '#484848', antenna: '#353535' } },
    ]
};

// Store original material colors for the current model
let originalMaterialColors = {};

// Apply a frame color preset to the phone model
function setPhoneFrameColor(presetId, deviceType) {
    if (!phoneModel) return;

    deviceType = deviceType || currentDeviceModel;
    const presets = frameColorPresets[deviceType];
    if (!presets) return;

    const preset = presets.find(p => p.id === presetId);
    if (!preset) return;

    phoneModel.traverse((child) => {
        if (child.isMesh && child.material) {
            const matName = (child.material.name || '').toLowerCase();
            if (preset.materials[matName]) {
                child.material.color.set(preset.materials[matName]);
            }
        }
    });

    requestThreeJSRender();
}

// Apply frame color to a cached model (for side previews)
function setCachedModelFrameColor(presetId, deviceType) {
    const cached = phoneModelCache[deviceType];
    if (!cached?.loaded) return;

    const presets = frameColorPresets[deviceType];
    if (!presets) return;

    const preset = presets.find(p => p.id === presetId);
    if (!preset) return;

    cached.model.traverse((child) => {
        if (child.isMesh && child.material) {
            const matName = (child.material.name || '').toLowerCase();
            if (preset.materials[matName]) {
                child.material.color.set(preset.materials[matName]);
            }
        }
    });
}

// Initialize Three.js scene
function initThreeJS() {
    if (isThreeJSInitialized) return;

    const container = document.getElementById('threejs-container');
    if (!container) return;

    // Create scene with a gradient background color (we'll update this dynamically)
    threeScene = new THREE.Scene();
    threeScene.background = new THREE.Color(0x667eea); // Default gradient start color

    // Create camera
    const aspect = 400 / 700;
    threeCamera = new THREE.PerspectiveCamera(35, aspect, 0.1, 1000);
    threeCamera.position.set(0, 0, 6);

    // MSAA keeps the frame edges smooth when the device is rotated
    // (especially visible at full export resolution)
    threeRenderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance'
    });
    threeRenderer.setSize(400, 700);
    // 1:1 with the output canvas — MSAA does the smoothing
    threeRenderer.setPixelRatio(1);
    threeRenderer.outputEncoding = THREE.sRGBEncoding;
    threeRenderer.toneMapping = THREE.NoToneMapping;
    // Disable automatic clearing - we control this manually
    threeRenderer.autoClear = false;

    container.appendChild(threeRenderer.domElement);

    // Add lights
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.5);
    threeScene.add(ambientLight);

    const keyLight = new THREE.DirectionalLight(0xffffff, 0.8);
    keyLight.position.set(2, 3, 4);
    threeScene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xffffff, 0.4);
    fillLight.position.set(-2, 1, 2);
    threeScene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffffff, 0.3);
    rimLight.position.set(0, -2, -3);
    threeScene.add(rimLight);

    // Add orbit controls (disabled - we use custom drag handling for better performance)
    // orbitControls = new THREE.OrbitControls(threeCamera, threeRenderer.domElement);
    // orbitControls.enableDamping = true;
    // orbitControls.dampingFactor = 0.05;
    // orbitControls.enableZoom = false;
    // orbitControls.enablePan = false;
    // orbitControls.rotateSpeed = 0.5;
    // orbitControls.minPolarAngle = Math.PI / 4;
    // orbitControls.maxPolarAngle = Math.PI * 3 / 4;
    // orbitControls.minAzimuthAngle = -Math.PI / 3;
    // orbitControls.maxAzimuthAngle = Math.PI / 3;

    isThreeJSInitialized = true;

    // Load the phone model - check state for which device to use
    let deviceToLoad = 'iphone';
    if (typeof state !== 'undefined' && typeof getScreenshotSettings === 'function') {
        const ss = getScreenshotSettings();
        if (ss?.device3D) {
            deviceToLoad = ss.device3D;
        }
    }
    currentDeviceModel = deviceToLoad;
    loadPhoneModel();

    // Start animation loop
    animateThreeJS();
}

// Remove any phone pivot from the scene except `keep` (default: none).
// Guards against leftover models from stale loads or interrupted renders.
function removeStrayPhonePivots(keep) {
    if (!threeScene) return;
    const stray = threeScene.children.filter(
        (c) => c !== keep && c.userData && c.userData.isPhonePivot
    );
    stray.forEach((pivot) => {
        threeScene.remove(pivot);
        disposeObject3D(pivot);
    });
}

function disposeObject3D(root) {
    root.traverse((child) => {
        if (!child.isMesh) return;
        child.geometry?.dispose();
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        materials.forEach((m) => {
            if (!m) return;
            m.map?.dispose();
            m.dispose();
        });
    });
}

// Drop helper meshes that ship with some Sketchfab models (backdrop
// planes, floors) so they neither render nor skew the bounding box used
// for centering and scaling.
function preparePhoneModel(scene, deviceType) {
    const cfg = deviceConfigs[deviceType] || deviceConfigs.iphone;
    if (!cfg.hiddenMaterials) return scene;
    const hidden = new Set(cfg.hiddenMaterials);
    const drop = [];
    scene.traverse((o) => {
        if (o.isMesh && hidden.has((o.material && o.material.name) || '')) drop.push(o);
    });
    drop.forEach((o) => { if (o.parent) o.parent.remove(o); });
    return scene;
}

// Build a centered/scaled model plus its pivot and screen overlay from the
// per-device alignment constants.
function assemblePhoneModel(scene, deviceType) {
    const cfg = deviceConfigs[deviceType] || deviceConfigs.iphone;
    const model = preparePhoneModel(scene, deviceType);

    const box = new THREE.Box3().setFromObject(model);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    model.position.sub(center);

    const maxDim = Math.max(size.x, size.y, size.z);
    const baseScale = 3.75 / Math.max(maxDim, 1e-6);
    model.scale.setScalar(baseScale);

    const offset = cfg.screenOffset;
    model.position.set(
        -offset.x * baseScale,
        -offset.y * baseScale,
        -offset.z * baseScale
    );

    const pivot = new THREE.Group();
    pivot.userData.isPhonePivot = true;
    pivot.add(model);

    const planeHeight = 4.3 * cfg.screenHeightFactor;
    const planeWidth = planeHeight * cfg.aspectRatio;
    const geometry = new THREE.PlaneGeometry(planeWidth, planeHeight);
    const material = new THREE.MeshBasicMaterial({
        color: 0x111111,
        side: THREE.DoubleSide
    });
    const screenPlane = new THREE.Mesh(geometry, material);
    screenPlane.position.set(offset.x, offset.y, offset.z);

    const rot = cfg.modelRotation || { x: 0, y: 0, z: 0 };
    screenPlane.rotation.set(
        -rot.x * Math.PI / 180,
        -rot.y * Math.PI / 180,
        -rot.z * Math.PI / 180
    );
    model.add(screenPlane);

    // Reference sizes with the pivot at scale 1, used to align the visible
    // screen (not the device shell) with the 2D screenshot size
    pivot.userData.screenHeightAtScale1 = planeHeight * baseScale;
    pivot.userData.frameHeightAtScale1 = size.y * baseScale;
    pivot.userData.frameWidthAtScale1 = size.x * baseScale;

    return { model, pivot, screenPlane, baseScale };
}

// Load the phone 3D model based on currentDeviceModel
function loadPhoneModel() {
    if (phoneModelLoading) return; // Prevent double loading
    phoneModelLoading = true;

    const loadId = ++phoneModelLoadId;
    const deviceType = currentDeviceModel;
    const config = deviceConfigs[deviceType] || deviceConfigs.iphone;
    const loader = new THREE.GLTFLoader();

    loader.load(
        config.modelPath,
        (gltf) => {
            if (loadId !== phoneModelLoadId) {
                disposeObject3D(gltf.scene); // A newer load superseded this one
                return;
            }
            phoneModelLoading = false;
            phoneModelLoadRetries = 0;

            const built = assemblePhoneModel(gltf.scene, deviceType);
            phoneModel = built.model;
            phonePivot = built.pivot;
            customScreenPlane = built.screenPlane;
            baseModelScale = built.baseScale;

            removeStrayPhonePivots(phonePivot);
            threeScene.add(phonePivot);

            phoneModelLoaded = true;

            // Apply initial settings from state
            if (typeof state !== 'undefined') {
                updateThreeJSBackground();
                const ss = typeof getScreenshotSettings === 'function' ? getScreenshotSettings() : state.defaults?.screenshot;
                const rotation3D = ss?.rotation3D || { x: 0, y: 0, z: 0 };
                setThreeJSRotation(rotation3D.x, rotation3D.y, rotation3D.z);

                // Apply frame color
                if (ss?.frameColor) {
                    setPhoneFrameColor(ss.frameColor, currentDeviceModel);
                }

                // Apply screenshot texture
                if (state.screenshots.length > 0) {
                    updateScreenTexture();
                }

                // Refresh canvas now that model is loaded (needed for side previews too)
                if (typeof updateCanvas === 'function') {
                    updateCanvas();
                }
            }

            console.log('Phone model loaded successfully');
        },
        (progress) => {
            const percent = Math.round(progress.loaded / progress.total * 100);
            console.log('Loading phone model... ' + percent + '%');
        },
        (error) => {
            if (loadId !== phoneModelLoadId) return;
            console.error('Error loading phone model:', error);
            // A failed load must not wedge the session: release the flag and
            // retry a few times, otherwise 3D stays blank until relaunch
            phoneModelLoading = false;
            if (phoneModelLoadRetries < 3) {
                phoneModelLoadRetries++;
                setTimeout(() => {
                    if (loadId === phoneModelLoadId && !phoneModelLoaded && !phoneModelLoading) {
                        loadPhoneModel();
                    }
                }, 1200);
            }
        }
    );
}

// ----- Device switching with a cross-fade -----------------------------
// The outgoing model stays on screen while the incoming one loads, then the
// two are blended over CROSS_FADE_MS so nothing disappears in between.
let pendingDeviceModel = null;
let crossFadeState = null;
const CROSS_FADE_MS = 260;

function isModelCrossFading() {
    return !!crossFadeState;
}

// Raise to render supersampled (export); 1 keeps the live preview fast.
function setThreeRenderSupersample(factor) {
    threeRenderSupersample = factor > 1 ? factor : 1;
}

// Leaving 3D / aborting: drop a pending load and settle any running fade
function cancelModelSwitch() {
    if (crossFadeState) finishCrossFade();
    if (pendingDeviceModel) {
        pendingDeviceModel = null;
        phoneModelLoadId++; // invalidates the in-flight load
        phoneModelLoading = false;
    }
}

// Pre-paint the incoming model with the current screenshot and frame color.
// Uses the global model refs internally, so swap them for the duration.
function applyModelAppearance(built, deviceType) {
    const savedModel = phoneModel;
    const savedPlane = customScreenPlane;
    phoneModel = built.model;
    customScreenPlane = built.screenPlane;
    try {
        const ss = typeof getScreenshotSettings === 'function'
            ? getScreenshotSettings()
            : (typeof state !== 'undefined' ? state.defaults && state.defaults.screenshot : null);
        if (ss && ss.frameColor && typeof setPhoneFrameColor === 'function') {
            setPhoneFrameColor(ss.frameColor, deviceType);
        }
        if (typeof state !== 'undefined' && state.screenshots.length > 0
            && typeof updateScreenTexture === 'function') {
            updateScreenTexture();
        }
    } finally {
        phoneModel = savedModel;
        customScreenPlane = savedPlane;
    }
}

function adoptModel(built, deviceType) {
    phonePivot = built.pivot;
    phoneModel = built.model;
    customScreenPlane = built.screenPlane;
    baseModelScale = built.baseScale;
    removeStrayPhonePivots(phonePivot);
    threeScene.add(phonePivot);
    currentDeviceModel = deviceType;
    phoneModelLoaded = true;

    if (typeof state !== 'undefined') {
        updateThreeJSBackground();
        const ss = typeof getScreenshotSettings === 'function' ? getScreenshotSettings() : state.defaults && state.defaults.screenshot;
        const rotation3D = (ss && ss.rotation3D) || { x: 0, y: 0, z: 0 };
        setThreeJSRotation(rotation3D.x, rotation3D.y, rotation3D.z);
    }
    if (typeof updateCanvas === 'function' && !window.suppressSwitchModelUpdate) {
        updateCanvas();
    }
}

function renderModelCrossFade(targetCanvas, width, height) {
    const st = crossFadeState;
    if (!st) return;
    const ctx = targetCanvas.getContext('2d');
    const savedPivot = phonePivot;

    // Outgoing model
    st.oldPivot.visible = true;
    st.newPivot.visible = false;
    phonePivot = st.oldPivot;
    ctx.globalAlpha = 1 - st.alpha;
    renderThreeJSToCanvas(targetCanvas, width, height, st.previousDeviceType);

    // Incoming model
    st.oldPivot.visible = false;
    st.newPivot.visible = true;
    phonePivot = st.newPivot;
    ctx.globalAlpha = st.alpha;
    renderThreeJSToCanvas(targetCanvas, width, height, st.deviceType);

    ctx.globalAlpha = 1;
    phonePivot = savedPivot;
}

function finishCrossFade() {
    const st = crossFadeState;
    if (!st) return;
    cancelAnimationFrame(st.raf);
    crossFadeState = null;

    threeScene.remove(st.oldPivot);
    disposeObject3D(st.oldPivot);

    st.newPivot.visible = true;
    st.newPivot.position.set(0, 0, 0);
    st.newPivot.scale.setScalar(1);

    phonePivot = st.newPivot;
    phoneModel = st.built.model;
    customScreenPlane = st.built.screenPlane;
    baseModelScale = st.built.baseScale;
    currentDeviceModel = st.deviceType;
    phoneModelLoaded = true;
    phoneModelLoading = false;
    pendingDeviceModel = null;

    removeStrayPhonePivots(st.newPivot);

    if (typeof state !== 'undefined') {
        updateThreeJSBackground();
        const ss = typeof getScreenshotSettings === 'function' ? getScreenshotSettings() : state.defaults && state.defaults.screenshot;
        const rotation3D = (ss && ss.rotation3D) || { x: 0, y: 0, z: 0 };
        setThreeJSRotation(rotation3D.x, rotation3D.y, rotation3D.z);
        if (ss && ss.frameColor && typeof setPhoneFrameColor === 'function') {
            setPhoneFrameColor(ss.frameColor, st.deviceType);
        }
        if (state.screenshots.length > 0 && typeof updateScreenTexture === 'function') {
            updateScreenTexture();
        }
    }
    if (typeof updateCanvas === 'function') updateCanvas();
}

function startCrossFade(oldPivot, built, deviceType, previousDeviceType) {
    // Start the incoming model exactly where the outgoing one sits
    built.pivot.position.copy(oldPivot.position);
    built.pivot.rotation.copy(oldPivot.rotation);
    built.pivot.scale.copy(oldPivot.scale);
    built.pivot.visible = false;
    threeScene.add(built.pivot);

    crossFadeState = {
        oldPivot,
        newPivot: built.pivot,
        built,
        deviceType,
        previousDeviceType,
        startedAt: performance.now(),
        alpha: 0,
        raf: 0
    };

    const step = (now) => {
        const st = crossFadeState;
        if (!st) return;
        const t = Math.min(1, (now - st.startedAt) / CROSS_FADE_MS);
        st.alpha = t * t * (3 - 2 * t); // smoothstep
        if (typeof updateCanvas === 'function') updateCanvas();
        if (t < 1) {
            st.raf = requestAnimationFrame(step);
        } else {
            finishCrossFade();
        }
    };
    crossFadeState.raf = requestAnimationFrame(step);
}

// Switch to a different phone model
function switchPhoneModel(deviceType) {
    if (!deviceConfigs[deviceType]) {
        console.error('Unknown device type:', deviceType);
        return;
    }

    // Already on its way to this device
    if (pendingDeviceModel === deviceType) return;

    // Settle any fade that is still running before starting a new switch
    if (crossFadeState) finishCrossFade();
    if (currentDeviceModel === deviceType && (phoneModelLoaded || phoneModelLoading)) return;

    const previousDeviceType = currentDeviceModel;
    const oldPivot = phonePivot;
    const hadModel = phoneModelLoaded && !!oldPivot;

    pendingDeviceModel = deviceType;
    const loadId = ++phoneModelLoadId;
    phoneModelLoading = true;

    // Note: the outgoing model stays untouched (and visible) until the
    // incoming one is ready, so the canvas never goes blank meanwhile.

    const config = deviceConfigs[deviceType];
    const loader = new THREE.GLTFLoader();

    loader.load(
        config.modelPath,
        (gltf) => {
            if (loadId !== phoneModelLoadId) {
                disposeObject3D(gltf.scene); // A newer load superseded this one
                return;
            }
            phoneModelLoading = false;

            const built = assemblePhoneModel(gltf.scene, deviceType);
            applyModelAppearance(built, deviceType);

            if (!hadModel) {
                pendingDeviceModel = null;
                adoptModel(built, deviceType);
                return;
            }

            // Drop any strays but keep the outgoing model in place
            removeStrayPhonePivots(oldPivot);
            startCrossFade(oldPivot, built, deviceType, previousDeviceType);
            console.log(deviceType + ' model loaded, cross-fading');
        },
        (progress) => {
            const percent = Math.round(progress.loaded / progress.total * 100);
            console.log('Loading ' + deviceType + ' model... ' + percent + '%');
        },
        (error) => {
            if (loadId !== phoneModelLoadId) return;
            phoneModelLoading = false;
            pendingDeviceModel = null;
            // Keep showing the outgoing model; the UI state is rolled back
            // by the caller on the next sync.
            console.error('Error loading ' + deviceType + ' model:', error);
        }
    );
}

// Load a phone model into the cache (for side preview rendering with different devices)
function loadCachedPhoneModel(deviceType) {
    if (!deviceConfigs[deviceType]) return Promise.reject('Unknown device type');

    // Already loaded or loading
    if (phoneModelCache[deviceType]?.loaded) {
        return Promise.resolve(phoneModelCache[deviceType]);
    }
    if (phoneModelCache[deviceType]?.loading) {
        return phoneModelCache[deviceType].loadingPromise;
    }

    const config = deviceConfigs[deviceType];
    const loader = new THREE.GLTFLoader();

    phoneModelCache[deviceType] = { loading: true, loaded: false };

    phoneModelCache[deviceType].loadingPromise = new Promise((resolve, reject) => {
        loader.load(
            config.modelPath,
            (gltf) => {
                const built = assemblePhoneModel(gltf.scene, deviceType);

                phoneModelCache[deviceType] = {
                    model: built.model,
                    pivot: built.pivot,
                    screenPlane: built.screenPlane,
                    baseScale: built.baseScale,
                    loaded: true,
                    loading: false
                };

                console.log('Cached ' + deviceType + ' model for side previews');
                resolve(phoneModelCache[deviceType]);
            },
            undefined,
            (error) => {
                console.error('Error loading cached ' + deviceType + ' model:', error);
                phoneModelCache[deviceType] = { loading: false, loaded: false };
                reject(error);
            }
        );
    });

    return phoneModelCache[deviceType].loadingPromise;
}

// Preload all device models for side previews
function preloadAllPhoneModels() {
    const deviceTypes = Object.keys(deviceConfigs);
    return Promise.all(deviceTypes.map(type => loadCachedPhoneModel(type).catch(() => null)));
}

// Create a rounded corner version of the screenshot
function createRoundedScreenImage(image, cornerRadius, deviceType) {
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');

    // Draw rounded rectangle path
    const w = canvas.width;
    const h = canvas.height;
    const r = cornerRadius;

    ctx.beginPath();
    // True circular corners (arcTo) — quadratic curves read as squarer
    // corners, which shows against the device frame's curvature
    ctx.moveTo(r, 0);
    ctx.arcTo(w, 0, w, h, r);
    ctx.arcTo(w, h, 0, h, r);
    ctx.arcTo(0, h, 0, 0, r);
    ctx.arcTo(0, 0, w, 0, r);
    ctx.closePath();

    // Clip to rounded rectangle and draw image
    ctx.clip();
    ctx.drawImage(image, 0, 0);

    const cfg = deviceConfigs[deviceType || currentDeviceModel] || deviceConfigs.iphone;
    if (cfg.screenCutout) drawScreenCutout(ctx, w, h, cfg.screenCutout);

    return canvas;
}

// Paint the physical display cutout (Dynamic Island / punch hole) over the
// screenshot so the hardware remains visible in 3D mode.
function drawScreenCutout(ctx, w, h, cutout) {
    const cw = cutout.w * w;
    const ch = cutout.h * h;
    const cx = cutout.cx * w;
    const cy = cutout.cy * h;
    ctx.save();
    ctx.fillStyle = cutout.color || '#000';
    ctx.beginPath();
    if (cutout.shape === 'circle') {
        ctx.arc(cx, cy, Math.min(cw, ch) / 2, 0, Math.PI * 2);
    } else {
        const r = Math.min(ch, cw) / 2;
        ctx.moveTo(cx - cw / 2 + r, cy - ch / 2);
        ctx.lineTo(cx + cw / 2 - r, cy - ch / 2);
        ctx.arc(cx + cw / 2 - r, cy, r, -Math.PI / 2, Math.PI / 2);
        ctx.lineTo(cx - cw / 2 + r, cy + ch / 2);
        ctx.arc(cx - cw / 2 + r, cy, r, Math.PI / 2, Math.PI * 1.5);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
}

// Update the screen texture with current screenshot
function updateScreenTexture() {
    if (!phoneModel) return;

    const screenshot = (typeof state !== 'undefined' && state.screenshots.length)
        ? state.screenshots[state.selectedIndex]
        : null;
    // Use getScreenshotImage() for localized image support
    const screenshotImage = screenshot
        ? (typeof getScreenshotImage === 'function' ? getScreenshotImage(screenshot) : screenshot.image)
        : null;

    if (!screenshot || !screenshotImage) {
        // No image to show (empty project / blank screen): fall back to the
        // default dark screen instead of keeping a stale texture
        if (customScreenPlane && customScreenPlane.material.map) {
            customScreenPlane.material.map.dispose();
            customScreenPlane.material.dispose();
            customScreenPlane.material = new THREE.MeshBasicMaterial({
                color: 0x111111,
                side: THREE.DoubleSide
            });
            if (screenTexture) {
                screenTexture.dispose();
                screenTexture = null;
            }
            requestThreeJSRender();
        }
        return;
    }

    // Create texture from screenshot
    if (screenTexture) {
        screenTexture.dispose();
    }

    // Create rounded corner version of the image using device-specific corner radius
    const config = deviceConfigs[currentDeviceModel] || deviceConfigs.iphone;
    const cornerRadius = Math.round(screenshotImage.width * config.cornerRadiusFactor);
    const roundedImage = createRoundedScreenImage(screenshotImage, cornerRadius, currentDeviceModel);

    screenTexture = new THREE.Texture(roundedImage);
    screenTexture.needsUpdate = true;
    screenTexture.encoding = THREE.sRGBEncoding;
    screenTexture.flipY = true;

    // Create a material for the screen with transparency for rounded corners
    const screenMaterial = new THREE.MeshBasicMaterial({
        map: screenTexture,
        side: THREE.FrontSide,
        transparent: true
    });

    // Apply to custom screen plane (preferred)
    if (customScreenPlane) {
        customScreenPlane.material.dispose();
        customScreenPlane.material = screenMaterial;
        console.log('Applied rounded texture to custom screen plane');
    }

    // Trigger render update
    requestThreeJSRender();
}

// Set 3D rotation from sliders (in degrees)
// Models that face away in their file (modelRotation.y = 180) are turned
// around to face the camera, which mirrors on-screen roll: a positive Z
// would spin opposite to a model that faces forward natively. Flip the
// user's Z so the slider means the same for every device.
function pivotRotationRadians(rotation3D, config) {
    const modelRot = config.modelRotation || { x: 0, y: 0, z: 0 };
    const baseY = ((modelRot.y % 360) + 360) % 360;
    const mirrored = Math.abs(baseY - 180) < 0.5;
    return {
        x: (rotation3D.x + modelRot.x) * Math.PI / 180,
        y: (rotation3D.y + modelRot.y) * Math.PI / 180,
        z: ((mirrored ? -rotation3D.z : rotation3D.z) + modelRot.z) * Math.PI / 180
    };
}

function setThreeJSRotation(rotX, rotY, rotZ) {
    if (!phonePivot) return;

    // Add the device's base model rotation to the user's rotation
    const config = deviceConfigs[currentDeviceModel] || deviceConfigs.iphone;
    const r = pivotRotationRadians({ x: rotX, y: rotY, z: rotZ }, config);

    // Rotate the pivot (which rotates around the screen center)
    phonePivot.rotation.set(r.x, r.y, r.z);

    // Trigger render update
    requestThreeJSRender();
}

// Set 3D scale
function setThreeJSScale(scale) {
    if (!phoneModel) return;

    phoneModel.scale.setScalar(baseModelScale * (scale / 100));

    // Trigger render update
    requestThreeJSRender();
}

// Render on demand instead of continuous animation loop
let renderRequested = false;

function requestThreeJSRender() {
    if (renderRequested) return;
    renderRequested = true;
    requestAnimationFrame(() => {
        renderRequested = false;
        if (threeRenderer && threeScene && threeCamera) {
            threeRenderer.clear();
            threeRenderer.render(threeScene, threeCamera);
        }
    });
}

// Legacy function name for compatibility - now triggers on-demand render
function animateThreeJS() {
    requestThreeJSRender();
}

// Render 3D phone only (with transparent background) to be composited.
// `deviceType` overrides the config used for base rotation (cross-fades
// render the outgoing and incoming models in the same frame).
function renderThreeJSToCanvas(targetCanvas, width, height, deviceType) {
    if (!threeRenderer || !threeScene || !threeCamera || !phonePivot) return;

    const device = deviceType || currentDeviceModel;
    const dims = { width: width || 1290, height: height || 2796 };

    // Store original values
    const originalBackground = threeScene.background;
    const originalPosition = phonePivot.position.clone();
    const originalScale = phonePivot.scale.clone();
    const originalRotation = phonePivot.rotation.clone();

    // Apply position, scale, and rotation from screenshot settings
    if (typeof state !== 'undefined') {
        // Use getScreenshotSettings() helper if available, otherwise fall back to defaults
        const ss = typeof getScreenshotSettings === 'function' ? getScreenshotSettings() : state.defaults?.screenshot;
        if (ss) {
            // Scale the screen to the same view fraction as a 2D screenshot
            const layout = threeDLayout(phonePivot, ss.scale);
            phonePivot.scale.setScalar(layout.pivotScale);

            // Position travel per ±100: device fully exits the view at the
            // extremes (device edge meets canvas edge)
            const xOffset = (ss.x / 100) * layout.travelX;
            const yOffset = -(ss.y / 100) * layout.travelY; // minus keeps y positive = down
            phonePivot.position.set(
                xOffset + basePositionOffset.x,
                yOffset + basePositionOffset.y,
                basePositionOffset.z
            );

            // Rotation: apply 3D rotation from current screenshot settings + model base rotation
            const rotation3D = ss.rotation3D || { x: 0, y: 0, z: 0 };
            const config = deviceConfigs[device] || deviceConfigs.iphone;
            const r = pivotRotationRadians(rotation3D, config);
            phonePivot.rotation.set(r.x, r.y, r.z);
        }
    }

    // Set transparent background for compositing
    threeScene.background = null;
    threeRenderer.setClearColor(0x000000, 0); // Fully transparent clear color

    // Temporarily resize renderer. Exports raise the supersample factor so
    // shallow edges get extra coverage beyond 4x MSAA; the live preview
    // stays at 1x to keep dragging responsive.
    const factor = threeRenderSupersample > 1 ? threeRenderSupersample : 1;
    const oldSize = { width: 400, height: 700 };
    threeRenderer.setSize(Math.round(dims.width * factor), Math.round(dims.height * factor));
    threeCamera.aspect = dims.width / dims.height;
    threeCamera.updateProjectionMatrix();

    // Clear the renderer before drawing (ensures clean transparency)
    threeRenderer.clear();

    // Render with transparency
    threeRenderer.render(threeScene, threeCamera);

    // Draw to target canvas (compositing the 3D phone onto existing content)
    const ctx = targetCanvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(threeRenderer.domElement, 0, 0, dims.width, dims.height);

    // Restore size, background, and model transforms
    threeRenderer.setSize(oldSize.width, oldSize.height);
    threeCamera.aspect = oldSize.width / oldSize.height;
    threeCamera.updateProjectionMatrix();
    threeScene.background = originalBackground;
    phonePivot.position.copy(originalPosition);
    phonePivot.scale.copy(originalScale);
    phonePivot.rotation.copy(originalRotation);
}

// Render 3D for a specific screenshot index (used for side previews)
function renderThreeJSForScreenshot(targetCanvas, width, height, screenshotIndex) {
    if (!threeRenderer || !threeScene || !threeCamera) return;
    if (typeof state === 'undefined' || !state.screenshots[screenshotIndex]) return;

    const screenshot = state.screenshots[screenshotIndex];
    const ss = screenshot.screenshot;
    const dims = { width: width || 1290, height: height || 2796 };

    // Determine which device model this screenshot uses
    const screenshotDeviceType = ss.device3D || 'iphone';
    const config = deviceConfigs[screenshotDeviceType] || deviceConfigs.iphone;

    // Check if this screenshot uses the same device as currently active
    const useCurrentModel = screenshotDeviceType === currentDeviceModel && phonePivot;

    // Get the model to use (either current or from cache)
    let pivotToUse, screenPlaneToUse;

    if (useCurrentModel) {
        // Use the currently loaded model
        pivotToUse = phonePivot;
        screenPlaneToUse = customScreenPlane;
    } else {
        // Use cached model for different device
        const cached = phoneModelCache[screenshotDeviceType];
        if (!cached?.loaded) {
            // Model not cached yet - trigger loading and skip this render
            loadCachedPhoneModel(screenshotDeviceType).then(() => {
                // Trigger a re-render once model is loaded
                if (typeof updateCanvas === 'function') {
                    updateCanvas();
                }
            });
            return;
        }
        pivotToUse = cached.pivot;
        screenPlaneToUse = cached.screenPlane;

        // Add cached pivot to scene temporarily
        threeScene.add(pivotToUse);
    }

    // Store original values
    const originalBackground = threeScene.background;
    const originalPosition = pivotToUse.position.clone();
    const originalScale = pivotToUse.scale.clone();
    const originalRotation = pivotToUse.rotation.clone();

    // Hide the current model if we're using a different one
    if (!useCurrentModel && phonePivot) {
        phonePivot.visible = false;
    }

    // Temporarily update screen texture for this screenshot
    // Use getScreenshotImage() for localized image support
    const screenshotImage = typeof getScreenshotImage === 'function'
        ? getScreenshotImage(screenshot)
        : screenshot?.image;
    const oldMaterial = screenPlaneToUse ? screenPlaneToUse.material : null;
    if (screenshotImage && screenPlaneToUse) {
        const cornerRadius = Math.round(screenshotImage.width * config.cornerRadiusFactor);
        const roundedImage = createRoundedScreenImage(screenshotImage, cornerRadius, screenshotDeviceType);
        const newTexture = new THREE.Texture(roundedImage);
        newTexture.needsUpdate = true;
        newTexture.encoding = THREE.sRGBEncoding;
        newTexture.flipY = true;

        const newMaterial = new THREE.MeshBasicMaterial({
            map: newTexture,
            side: THREE.FrontSide,
            transparent: true
        });
        screenPlaneToUse.material = newMaterial;
    }

    // Apply frame color for this screenshot
    if (ss.frameColor) {
        if (useCurrentModel) {
            setPhoneFrameColor(ss.frameColor, screenshotDeviceType);
        } else {
            setCachedModelFrameColor(ss.frameColor, screenshotDeviceType);
        }
    }

    // Apply rotation for this screenshot + model base rotation
    const rotation3D = ss.rotation3D || { x: 0, y: 0, z: 0 };
    const r = pivotRotationRadians(rotation3D, config);
    pivotToUse.rotation.set(r.x, r.y, r.z);

    // Apply scale and position (screen sized like the 2D screenshot; travel
    // per ±100 makes the device fully exit the view at the extremes)
    const layout = threeDLayout(pivotToUse, ss.scale);
    pivotToUse.scale.setScalar(layout.pivotScale);
    const xOffset = (ss.x / 100) * layout.travelX;
    const yOffset = -(ss.y / 100) * layout.travelY;
    pivotToUse.position.set(
        xOffset + basePositionOffset.x,
        yOffset + basePositionOffset.y,
        basePositionOffset.z
    );

    // Set transparent background for compositing
    threeScene.background = null;
    threeRenderer.setClearColor(0x000000, 0); // Fully transparent clear color

    // Temporarily resize renderer. Export/side previews are rendered with
    // 2x supersampling: 4x MSAA alone leaves visible steps on edges that are
    // nearly horizontal/vertical; the downsample adds the missing coverage.
    const oldSize = { width: 400, height: 700 };
    const ssFactor = 2;
    threeRenderer.setSize(dims.width * ssFactor, dims.height * ssFactor);
    threeCamera.aspect = dims.width / dims.height;
    threeCamera.updateProjectionMatrix();

    // Clear the renderer before drawing (ensures clean transparency)
    threeRenderer.clear();

    // Render with transparency
    threeRenderer.render(threeScene, threeCamera);

    // Draw to target canvas (composite 3D phone onto existing background)
    const ctx = targetCanvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(threeRenderer.domElement, 0, 0, dims.width, dims.height);

    // Restore everything
    threeRenderer.setSize(oldSize.width, oldSize.height);
    threeCamera.aspect = oldSize.width / oldSize.height;
    threeCamera.updateProjectionMatrix();
    threeScene.background = originalBackground;
    pivotToUse.position.copy(originalPosition);
    pivotToUse.scale.copy(originalScale);
    pivotToUse.rotation.copy(originalRotation);

    // Restore original material
    if (oldMaterial && screenPlaneToUse) {
        // Dispose the temporary material
        if (screenPlaneToUse.material !== oldMaterial) {
            screenPlaneToUse.material.map?.dispose();
            screenPlaneToUse.material.dispose();
        }
        screenPlaneToUse.material = oldMaterial;
    }

    // Restore frame color on current model if we changed it
    if (useCurrentModel && ss.frameColor && typeof state !== 'undefined') {
        const currentSS = typeof getScreenshotSettings === 'function' ? getScreenshotSettings() : null;
        if (currentSS?.frameColor) {
            setPhoneFrameColor(currentSS.frameColor, currentDeviceModel);
        }
    }

    // Clean up: remove cached model from scene and restore current model visibility
    if (!useCurrentModel) {
        threeScene.remove(pivotToUse);
        if (phonePivot) {
            phonePivot.visible = true;
        }
    }
}

// Show/hide Three.js container
function showThreeJS(show) {
    const container = document.getElementById('threejs-container');
    const canvas = document.getElementById('preview-canvas');

    // In 3D mode, we show the 2D canvas (which composites everything)
    // The Three.js container is hidden but used for rendering
    if (container) {
        container.style.display = 'none'; // Always hidden - we render to 2D canvas
    }
    if (canvas) {
        canvas.style.display = 'block'; // Always visible
    }

    if (show && !isThreeJSInitialized) {
        initThreeJS();
    } else if (show && !phoneModelLoaded && !phoneModelLoading) {
        // Initial load failed earlier (or was never started): try again
        loadPhoneModel();
    }

    // Apply current rotation and background
    if (show && typeof state !== 'undefined') {
        updateThreeJSBackground();
        if (phoneModel) {
            const ss = typeof getScreenshotSettings === 'function' ? getScreenshotSettings() : state.defaults?.screenshot;
            const rotation3D = ss?.rotation3D || { x: 0, y: 0, z: 0 };
            setThreeJSRotation(rotation3D.x, rotation3D.y, rotation3D.z);
            updateScreenTexture();
        }
    }
}

// Get Three.js canvas for export
function getThreeJSCanvas() {
    return threeRenderer ? threeRenderer.domElement : null;
}

// Update Three.js scene background from state
function updateThreeJSBackground() {
    if (!threeScene || typeof state === 'undefined') return;

    // Use getBackground() helper if available, otherwise fall back to defaults
    const bg = typeof getBackground === 'function' ? getBackground() : state.defaults?.background;
    if (!bg) return;

    if (bg.type === 'solid') {
        threeScene.background = new THREE.Color(bg.solid);
    } else if (bg.type === 'gradient') {
        // Use the first gradient color as background (Three.js doesn't support gradients natively)
        const firstStop = bg.gradient.stops[0];
        if (firstStop) {
            threeScene.background = new THREE.Color(firstStop.color);
        }
    } else {
        // For image backgrounds, use a neutral color
        threeScene.background = new THREE.Color(0x1a1a2e);
    }

    // Trigger render update
    requestThreeJSRender();
}

// Cleanup
function disposeThreeJS() {
    if (screenTexture) {
        screenTexture.dispose();
    }
    if (threeRenderer) {
        threeRenderer.dispose();
    }
    isThreeJSInitialized = false;
    phoneModelLoaded = false;
}

// Interactive drag on the preview canvas: plain drag moves the screenshot
// (works in both Frameless 2D and 3D modes), Option/Alt+drag rotates
// (3D only).
let isDragging3D = false;
let isAltDragging = false;
let isPanningCanvas = false;
let lastMouseX = 0;
let lastMouseY = 0;
let dragUpdatePending = false;

// Layout metrics for a scale percentage: the SCREEN (not the shell) is
// sized to the same fraction of the view as a 2D screenshot, so 70% looks
// identically large in Frameless and device modes. Travel per ±100 keeps
// the "device fully exits the view" semantics using the real frame size.
function threeDLayout(pivot, scalePercent) {
    const visibleH = 2 * threeCamera.position.z *
        Math.tan((threeCamera.fov / 2) * Math.PI / 180);
    // The render camera's aspect is temporarily switched to the target
    // canvas ratio while compositing — measure THAT, not the preview
    // camera's, or the horizontal travel comes out too large
    const canvas = document.getElementById('preview-canvas');
    const aspect = (canvas && canvas.height) ? canvas.width / canvas.height : threeCamera.aspect;
    const visibleW = visibleH * aspect;
    const u = (pivot && pivot.userData) || {};
    const screenH1 = u.screenHeightAtScale1 || 2;
    const frameH1 = u.frameHeightAtScale1 || 3.75;
    const frameW1 = u.frameWidthAtScale1 || 1.7;
    const s = (scalePercent || 0) / 100;
    const pivotScale = Math.max((visibleH * s) / Math.max(screenH1, 1e-6), 1e-4);
    return {
        pivotScale,
        travelX: Math.max((visibleW + frameW1 * pivotScale) / 2, 0.05),
        travelY: Math.max((visibleH + frameH1 * pivotScale) / 2, 0.05)
    };
}

function getUse3D() {
    if (typeof getScreenshotSettings === 'function') {
        const ss = getScreenshotSettings();
        return ss?.use3D || false;
    }
    return state.defaults?.screenshot?.use3D || false;
}

// Approximate device rectangle in preview-canvas pixel space for the
// current scale/position (rotation3D ignored — same simplification as the
// other hit tests). Consumed by app.js for device hit-testing and the
// selection frame in 3D mode.
window.__get3DDeviceRect = function (dims, ss) {
    if (!phonePivot || !threeCamera) return null;
    const layout = threeDLayout(phonePivot, ss.scale);
    const visibleH = 2 * threeCamera.position.z *
        Math.tan((threeCamera.fov / 2) * Math.PI / 180);
    const visibleW = visibleH * (dims.width / dims.height);
    const frameW = (phonePivot.userData.frameWidthAtScale1 || 1.7) * layout.pivotScale;
    const frameH = (phonePivot.userData.frameHeightAtScale1 || 3.75) * layout.pivotScale;
    const xOffset = ((ss.x || 0) / 100) * layout.travelX + basePositionOffset.x;
    const yOffset = -((ss.y || 0) / 100) * layout.travelY + basePositionOffset.y;
    const pxPerWorldX = dims.width / visibleW;
    const pxPerWorldY = dims.height / visibleH;
    const cx = dims.width / 2 + xOffset * pxPerWorldX;
    const cy = dims.height / 2 - yOffset * pxPerWorldY;
    const w = frameW * pxPerWorldX;
    const h = frameH * pxPerWorldY;
    return { x: cx - w / 2, y: cy - h / 2, w, h, cx, cy };
};

function setup3DCanvasInteraction() {
    const canvas = document.getElementById('preview-canvas');
    if (!canvas) return;

    canvas.addEventListener('pointerdown', (e) => {
        if (typeof state === 'undefined') return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        // Ctrl/⌘+drag pans the whole canvas view instead of the device
        isPanningCanvas = !!(e.ctrlKey || e.metaKey);
        // app.js owns canvas selection: plain and Alt drags only start ON
        // the device (resize handles count as app.js territory). Clicks
        // elsewhere select/deselect there and must not move the device.
        if (!isPanningCanvas) {
            const onHandle = typeof window.__hitTestSelectionHandle === 'function' &&
                window.__hitTestSelectionHandle(e.clientX, e.clientY);
            const onDevice = !onHandle &&
                typeof window.__hitTestDevice === 'function' &&
                window.__hitTestDevice(e.clientX, e.clientY);
            if (!onDevice) return;
        }
        isDragging3D = true;
        // Rotation only applies to the 3D device; 2D drag is always move
        isAltDragging = e.altKey && getUse3D() && !isPanningCanvas;
        window.__threeDeviceDragging = true;
        lastMouseX = e.clientX;
        lastMouseY = e.clientY;
        // Capture the pointer so the drag keeps working when the cursor
        // leaves the canvas (even outside the window) until the button
        // is released
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
        canvas.style.cursor = 'grabbing';
    });

    canvas.addEventListener('pointermove', (e) => {
        if (!isDragging3D || typeof state === 'undefined') return;
        if (isPanningCanvas) {
            // Ctrl/⌘+drag: pan the canvas view
            window.appCanvasPanBy?.(e.clientX - lastMouseX, e.clientY - lastMouseY);
            lastMouseX = e.clientX;
            lastMouseY = e.clientY;
            return;
        }
        if (!isDragging3D || typeof state === 'undefined') return;
        // Don't move the screenshot while dragging an element
        const wrapper = document.getElementById('canvas-wrapper');
        if (wrapper && wrapper.classList.contains('element-dragging')) {
            isDragging3D = false;
            isAltDragging = false;
            canvas.style.cursor = '';
            return;
        }

        const deltaX = e.clientX - lastMouseX;
        const deltaY = e.clientY - lastMouseY;
        lastMouseX = e.clientX;
        lastMouseY = e.clientY;

        // Get current screenshot settings
        const ss = typeof getScreenshotSettings === 'function' ? getScreenshotSettings() : state.defaults?.screenshot;
        if (!ss) return;

        if (isAltDragging) {
            // Option+drag (3D): rotate
            if (!ss.rotation3D) ss.rotation3D = { x: 0, y: 0, z: 0 };

            ss.rotation3D.y = Math.max(-45, Math.min(45, ss.rotation3D.y + deltaX * 0.5));
            ss.rotation3D.x = Math.max(-45, Math.min(45, ss.rotation3D.x + deltaY * 0.5));

            // Update sliders
            document.getElementById('rotation-3d-y').value = ss.rotation3D.y;
            document.getElementById('rotation-3d-y-value').textContent = Math.round(ss.rotation3D.y) + '°';
            document.getElementById('rotation-3d-x').value = ss.rotation3D.x;
            document.getElementById('rotation-3d-x-value').textContent = Math.round(ss.rotation3D.x) + '°';

            // Apply rotation directly to model (fast path - skip full updateCanvas)
            setThreeJSRotation(ss.rotation3D.x, ss.rotation3D.y, ss.rotation3D.z);
        } else {
            // Plain drag: move position (symmetric ±100, 0 = center).
            // The ss.y direction matches in 2D and 3D (positive = down).
            const rect = canvas.getBoundingClientRect();
            let factorX = 200 / rect.width;
            let factorY = 200 / rect.height;

            if (getUse3D()) {
                // 1:1 tracking: convert mouse pixels to x/y units through
                // the 3D camera projection, so the device follows the mouse.
                // Same travel-per-100 the positioning code uses.
                const container = document.getElementById('threejs-container');
                const h = (container && container.clientHeight) || rect.height;
                const visibleH = 2 * threeCamera.position.z *
                    Math.tan((threeCamera.fov / 2) * Math.PI / 180);
                const pxPerWorld = h / visibleH;
                const layout = threeDLayout(phonePivot, ss.scale || 70);
                factorX = 100 / (layout.travelX * pxPerWorld);
                factorY = 100 / (layout.travelY * pxPerWorld);
            }

            ss.x = Math.max(-100, Math.min(100, ss.x + deltaX * factorX));
            ss.y = Math.max(-100, Math.min(100, ss.y + deltaY * factorY));

            // Snap the device center onto the canvas center within 3 pt
            if (typeof window.__snapDeviceToCenter === 'function') {
                window.__snapDeviceToCenter(ss);
            }

            // Update sliders
            document.getElementById('screenshot-x').value = ss.x;
            document.getElementById('screenshot-x-value').textContent = Math.round(ss.x) + '%';
            document.getElementById('screenshot-y').value = ss.y;
            document.getElementById('screenshot-y-value').textContent = Math.round(ss.y) + '%';
        }

        // Throttle updateCanvas calls using requestAnimationFrame
        if (!dragUpdatePending) {
            dragUpdatePending = true;
            requestAnimationFrame(() => {
                dragUpdatePending = false;
                if (typeof updateCanvas === 'function') {
                    updateCanvas();
                    // Center guides while the snapped device is being dragged
                    // (not during Alt rotation, which doesn't change position)
                    if (!isAltDragging && typeof drawSnapGuides === 'function') drawSnapGuides();
                }
            });
        }
    });

    const endCanvasDrag = () => {
        if (isDragging3D) {
            isDragging3D = false;
            isAltDragging = false;
            isPanningCanvas = false;
            window.__threeDeviceDragging = false;
            // app.js restores the hover cursor on the next mousemove
            canvas.style.cursor = '';
            // Redraw so the snap guides don't stay painted after the drag
            if (typeof updateCanvas === 'function') updateCanvas();
        }
    };
    canvas.addEventListener('pointerup', endCanvasDrag);
    canvas.addEventListener('pointercancel', endCanvasDrag);
}

// Initialize interaction when DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setup3DCanvasInteraction);
} else {
    setup3DCanvasInteraction();
}
