// Shared OpenAI configuration for the inspection tools.
const API_CONFIG = {
    BASE_URL: 'https://api.openai.com/v1/responses',
    MODEL: 'gpt-4.1',
    MAX_TOKENS: 2000,
    TEMPERATURE: 0.3
};

function setAPIKey(apiKey) {
    localStorage.setItem('chatgpt_api_key', apiKey);
}

function getAPIKey() {
    const key = localStorage.getItem('chatgpt_api_key') || '';
    return /^sk-(?!ant-)/.test(key) ? key : '';
}

function isAPIKeyConfigured() {
    return Boolean(getAPIKey());
}

// Helper to split a base64 data URL into media type + raw base64 data
function parseDataUrl(dataUrl) {
    const match = dataUrl.match(/^data:(image\/[a-zA-Z]+);base64,(.*)$/);
    if (!match) {
        throw new Error('Image data is not a valid base64 data URL');
    }
    return { mediaType: match[1], base64Data: match[2] };
}

function getAITextContent(responseData) {
    if (responseData.status !== 'completed') return '';
    return (responseData.output || [])
        .filter(item => item.type === 'message' && item.role === 'assistant')
        .flatMap(item => item.content || [])
        .filter(block => block.type === 'output_text' && typeof block.text === 'string')
        .map(block => block.text)
        .join('\n')
        .trim();
}

async function sendOpenAIRequest({ apiKey, payload, signal }) {
    const { messages, system, max_tokens, ...options } = payload;
    const input = messages.map(({ role, content }) => ({
        role,
        content: Array.isArray(content) ? content.map(block => block.type === 'image'
            ? { type: 'input_image', image_url: `data:${block.source.media_type};base64,${block.source.data}`, detail: 'high' }
            : { type: 'input_text', text: block.text }) : content
    }));
    return fetch(API_CONFIG.BASE_URL, {
        signal,
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...options, input, instructions: system, max_output_tokens: max_tokens, store: false })
    });
}

async function analyzePhotoWithChatGPT(imageData, elevationType) {
    if (!isAPIKeyConfigured()) {
        throw new Error('API key not configured. Please provide your OpenAI API key.');
    }

    const apiKey = getAPIKey();
    const { mediaType, base64Data } = parseDataUrl(imageData);
    
    // Prepare the prompt for photo analysis
    const prompt = `Analyze this ${elevationType} elevation photo of a property for inspection purposes. Please evaluate:

1. Photo Quality:
   - Is the image clear and in focus?
   - Is the lighting adequate?
   - Is the photo taken from an appropriate distance?

2. Composition:
   - Does the photo capture the entire elevation?
   - Is the property centered and well-framed?
   - Are there any obstructions blocking the view?

3. Technical Issues:
   - Any blurriness or motion blur?
   - Overexposure or underexposure?
   - Poor angle or perspective?

4. Downspout documentation:
   - On any elevation, identify whether a downspout is visibly present, not just a gutter or unrelated pipe.
   - When a downspout is visible, set "downspoutVisible" to true. Prompt for a downspout photo with a tape measure showing readable scale and measurement endpoints. Never infer its size from appearance.

5. Recommendations:
   - What improvements could be made?
   - Should the photo be retaken?

Please respond in JSON format with the following structure:
{
  "overallQuality": "good" | "needs_improvement" | "poor",
  "confidence": number (0-100),
  "downspoutVisible": boolean,
  "splashguardVisible": boolean (true only for an identifiable gutter splashguard, not gutter covers, leaf guards or downspout splash blocks; do not infer a whole-property count),
  "garageDoorVisible": boolean (true only for an identifiable garage/overhead door, not a pedestrian door; do not infer repainting from an overview),
  "garageDoorWindowsVisible": boolean (true only when windows are visibly part of the garage door, not adjacent building windows or decorative panels; do not guess count, glazing type or damage),
  "issues": [
    {
      "type": "clarity" | "distance" | "lighting" | "composition" | "technical",
      "message": "Description of the issue",
      "severity": "low" | "medium" | "high"
    }
  ],
  "recommendations": [
    "Specific recommendation text"
  ],
  "shouldRetake": boolean
}

Respond with ONLY the raw JSON object above and nothing else - no explanation, no markdown code fences, no additional text before or after it.`;

    try {
        const response = await sendOpenAIRequest({
            apiKey,
            payload: {
                model: API_CONFIG.MODEL,
                max_tokens: API_CONFIG.MAX_TOKENS,
                messages: [
                    {
                        role: 'user',
                        content: [
                            {
                                type: 'image',
                                source: {
                                    type: 'base64',
                                    media_type: mediaType,
                                    data: base64Data
                                }
                            },
                            {
                                type: 'text',
                                text: prompt
                            }
                        ]
                    }
                ]
            }
        });

        if (!response.ok) {
            const errorData = await response.json();
            throw new Error(`API Error: ${response.status} - ${errorData.error?.message || 'Unknown error'}`);
        }

        const data = await response.json();
        const analysisText = getAITextContent(data);

        // Parse the JSON response
        try {
            const analysis = JSON.parse(analysisText);
            return analysis;
        } catch (parseError) {
            // If JSON parsing fails, try to extract information from text
            return parseTextResponse(analysisText);
        }

    } catch (error) {
        console.error('OpenAI API Error:', error);
        throw error;
    }
}

// Fallback function to parse text response if JSON parsing fails
function parseTextResponse(text) {
    // This is a fallback for when the API doesn't return proper JSON
    const analysis = {
        overallQuality: 'needs_improvement',
        confidence: 70,
        issues: [],
        recommendations: [],
        shouldRetake: false
    };

    // Simple text parsing to extract key information
    const lowerText = text.toLowerCase();
    
    if (lowerText.includes('good') || lowerText.includes('excellent') || lowerText.includes('clear')) {
        analysis.overallQuality = 'good';
        analysis.confidence = 85;
    } else if (lowerText.includes('poor') || lowerText.includes('bad') || lowerText.includes('unclear')) {
        analysis.overallQuality = 'poor';
        analysis.confidence = 60;
    }

    if (lowerText.includes('blur') || lowerText.includes('unclear')) {
        analysis.issues.push({
            type: 'clarity',
            message: 'Photo appears blurry or unclear',
            severity: 'high'
        });
        analysis.shouldRetake = true;
    }

    if (lowerText.includes('too close') || lowerText.includes('distance')) {
        analysis.issues.push({
            type: 'distance',
            message: 'Photo may be taken from too close',
            severity: 'medium'
        });
    }

    if (lowerText.includes('lighting') || lowerText.includes('dark') || lowerText.includes('bright')) {
        analysis.issues.push({
            type: 'lighting',
            message: 'Lighting issues detected',
            severity: 'medium'
        });
    }

    if (lowerText.includes('retake') || lowerText.includes('take again')) {
        analysis.shouldRetake = true;
    }

    return analysis;
}

// Function to convert image file to base64
function convertImageToBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = error => reject(error);
        reader.readAsDataURL(file);
    });
}

// Function to resize image for API (to reduce payload size)
function resizeImageForAPI(imageData, maxWidth = 1024, maxHeight = 1024) {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            
            // Calculate new dimensions
            let { width, height } = img;
            if (width > height) {
                if (width > maxWidth) {
                    height = (height * maxWidth) / width;
                    width = maxWidth;
                }
            } else {
                if (height > maxHeight) {
                    width = (width * maxHeight) / height;
                    height = maxHeight;
                }
            }
            
            canvas.width = width;
            canvas.height = height;
            
            // Draw and convert to base64
            ctx.drawImage(img, 0, 0, width, height);
            const resizedData = canvas.toDataURL('image/jpeg', 0.8);
            resolve(resizedData);
        };
        img.src = imageData;
    });
}

// Export functions for use in other files
window.API_CONFIG = API_CONFIG;
window.setAPIKey = setAPIKey;
window.getAPIKey = getAPIKey;
window.isAPIKeyConfigured = isAPIKeyConfigured;
window.analyzePhotoWithChatGPT = analyzePhotoWithChatGPT;
window.convertImageToBase64 = convertImageToBase64;
window.resizeImageForAPI = resizeImageForAPI;
