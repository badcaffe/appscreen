// LLM Provider Configuration
// Centralized configuration for all AI translation providers and models

const llmProviders = {
    anthropic: {
        name: 'Anthropic (Claude)',
        keyPrefix: 'sk-ant-',
        storageKey: 'claudeApiKey',
        modelStorageKey: 'anthropicModel',
        models: [
            { id: 'claude-haiku-4-5-20251001', name: 'Claude Haiku 4.5 ($)' },
            { id: 'claude-sonnet-4-5-20250929', name: 'Claude Sonnet 4.5 ($$)' },
            { id: 'claude-opus-4-5-20251101', name: 'Claude Opus 4.5 ($$$)' }
        ],
        defaultModel: 'claude-sonnet-4-5-20250929'
    },
    openai: {
        name: 'OpenAI (GPT)',
        keyPrefix: 'sk-',
        storageKey: 'openaiApiKey',
        modelStorageKey: 'openaiModel',
        models: [
            { id: 'gpt-5.1-2025-11-13', name: 'GPT-5.1 ($$$)' },
            { id: 'gpt-5-mini-2025-08-07', name: 'GPT-5 Mini ($$)' },
            { id: 'gpt-5-nano-2025-08-07', name: 'GPT-5 Nano ($)' }
        ],
        defaultModel: 'gpt-5-mini-2025-08-07'
    },
    google: {
        name: 'Google (Gemini)',
        keyPrefix: 'AIza',
        storageKey: 'googleApiKey',
        modelStorageKey: 'googleModel',
        models: [
            { id: 'gemini-3-flash-preview', name: 'Gemini 3 Flash (Preview) ($$)' },
            { id: 'gemini-3-pro-preview', name: 'Gemini 3 Pro (Preview) ($$$)' },
            { id: 'gemini-2.5-flash-lite', name: 'Gemini 2.5 Flash-Lite ($)' },
            { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash ($$)' },
            { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro ($$$)' }
        ],
        defaultModel: 'gemini-2.5-flash'
    },
    deepseek: {
        name: 'DeepSeek',
        keyPrefix: 'sk-',
        storageKey: 'deepseekApiKey',
        modelStorageKey: 'deepseekModel',
        baseUrl: 'https://api.deepseek.com',
        keyUrl: 'https://platform.deepseek.com/api_keys',
        vision: false, // text-only API: unusable for image analysis
        models: [
            { id: 'deepseek-chat', name: 'DeepSeek Chat ($)' },
            { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner ($$)' }
        ],
        defaultModel: 'deepseek-chat'
    },
    zai: {
        name: 'Z.ai (GLM)',
        storageKey: 'zaiApiKey',
        modelStorageKey: 'zaiModel',
        baseUrl: 'https://api.z.ai/api/paas/v4',
        keyUrl: 'https://z.ai/manage-apikey/apikey-list',
        visionModel: 'glm-4.5v',
        models: [
            { id: 'glm-4.6', name: 'GLM-4.6 ($$)' },
            { id: 'glm-4.5', name: 'GLM-4.5 ($$)' },
            { id: 'glm-4.5-air', name: 'GLM-4.5-Air ($)' }
        ],
        defaultModel: 'glm-4.6'
    },
    bigmodel: {
        name: 'BigModel.cn (GLM)',
        storageKey: 'bigmodelApiKey',
        modelStorageKey: 'bigmodelModel',
        baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
        keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
        visionModel: 'glm-4.5v',
        models: [
            { id: 'glm-4.6', name: 'GLM-4.6 ($$)' },
            { id: 'glm-4.5', name: 'GLM-4.5 ($$)' },
            { id: 'glm-4.5-flash', name: 'GLM-4.5-Flash (Free)' },
            { id: 'glm-4.5-air', name: 'GLM-4.5-Air ($)' }
        ],
        defaultModel: 'glm-4.5-flash'
    },
    qwen: {
        name: 'Qwen (DashScope)',
        storageKey: 'qwenApiKey',
        modelStorageKey: 'qwenModel',
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        keyUrl: 'https://bailian.console.aliyun.com/?apiKey=1',
        visionModel: 'qwen-vl-max',
        models: [
            { id: 'qwen-max', name: 'Qwen Max ($$$)' },
            { id: 'qwen-plus', name: 'Qwen Plus ($$)' },
            { id: 'qwen-turbo', name: 'Qwen Turbo ($)' }
        ],
        defaultModel: 'qwen-plus'
    },
    minimax: {
        name: 'MiniMax',
        storageKey: 'minimaxApiKey',
        modelStorageKey: 'minimaxModel',
        baseUrl: 'https://api.minimax.chat/v1',
        keyUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
        models: [
            { id: 'MiniMax-M2', name: 'MiniMax M2 ($$)' },
            { id: 'MiniMax-Text-01', name: 'MiniMax Text-01 ($$)' }
        ],
        defaultModel: 'MiniMax-M2'
    },
    custom: {
        name: 'Custom (OpenAI-compatible)',
        storageKey: 'customApiKey',
        modelStorageKey: 'customModel',
        baseUrlStorageKey: 'customBaseUrl',
        custom: true
    }
};

/**
 * Get the selected model for a provider
 * @param {string} provider - Provider key (anthropic, openai, google)
 * @returns {string} - Model ID
 */
function getSelectedModel(provider) {
    const config = llmProviders[provider];
    if (!config) return null;
    return localStorage.getItem(config.modelStorageKey) || config.defaultModel;
}

/**
 * Get the selected provider
 * @returns {string} - Provider key
 */
function getSelectedProvider() {
    return localStorage.getItem('aiProvider') || 'anthropic';
}

/**
 * Get API key for a provider
 * @param {string} provider - Provider key
 * @returns {string|null} - API key or null
 */
function getApiKey(provider) {
    const config = llmProviders[provider];
    if (!config) return null;
    return localStorage.getItem(config.storageKey);
}

/**
 * Validate API key format for a provider
 * @param {string} provider - Provider key
 * @param {string} key - API key to validate
 * @returns {boolean} - Whether key format is valid
 */
function validateApiKeyFormat(provider, key) {
    const config = llmProviders[provider];
    if (!config) return false;
    if (config.custom) return true;
    return key.startsWith(config.keyPrefix);
}

/**
 * Generate HTML options for model select dropdown
 * @param {string} provider - Provider key
 * @param {string} selectedModel - Currently selected model ID (optional)
 * @returns {string} - HTML string of option elements
 */
function generateModelOptions(provider, selectedModel = null) {
    const config = llmProviders[provider];
    if (!config) return '';

    const selected = selectedModel || getSelectedModel(provider);
    return config.models.map(model =>
        `<option value="${model.id}"${model.id === selected ? ' selected' : ''}>${model.name}</option>`
    ).join('\n');
}
