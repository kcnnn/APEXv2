// Hail Test Square JavaScript

// Current state
let currentStep = 'test-square'; // 'test-square', 'closeup-1', 'closeup-2', 'closeup-3'
let testSquarePhoto = null;
let closeupPhotos = [];
let stream = null;
let isAnalyzing = false;

// DOM elements
const photoTitle = document.getElementById('photoTitle');
const photoIcon = document.getElementById('photoIcon');
const photoInstructions = document.getElementById('photoInstructions');
const photoStatus = document.getElementById('photoStatus');
const cameraPreview = document.getElementById('cameraPreview');
const photoActions = document.getElementById('photoActions');
const photoPreview = document.getElementById('photoPreview');
const captureBtn = document.getElementById('captureBtn');
const switchCameraBtn = document.getElementById('switchCameraBtn');
const retakeBtn = document.getElementById('retakeBtn');
const confirmBtn = document.getElementById('confirmBtn');
const fileInput = document.getElementById('fileInput');
const aiAnalysis = document.getElementById('aiAnalysis');
const aiLoading = document.getElementById('aiLoading');
const aiResults = document.getElementById('aiResults');
const nextBtn = document.getElementById('nextBtn');
const progressFill = document.getElementById('progressFill');
const progressText = document.getElementById('progressText');
const closeupSection = document.getElementById('closeupSection');
const closeupSelection = document.getElementById('closeupSelection');
const closeupInstructions = document.getElementById('closeupInstructions');

// Initialize the page
document.addEventListener('DOMContentLoaded', function() {
    updateStepDisplay();
    updateProgress();
    updateChecklist();
    setupEventListeners();
});

function setupEventListeners() {
    captureBtn.addEventListener('click', openCamera);
    switchCameraBtn.addEventListener('click', switchCamera);
    retakeBtn.addEventListener('click', retakePhoto);
    confirmBtn.addEventListener('click', confirmPhoto);
    fileInput.addEventListener('change', handleFileSelect);
}

function updateStepDisplay() {
    switch (currentStep) {
        case 'test-square':
            photoTitle.textContent = 'Test Square Full View';
            photoIcon.textContent = '📸';
            photoInstructions.textContent = 'Take a full view photo of the 10\'x10\' test square. A normal roof-angle photo is acceptable when all four marked corners are visible.';
            closeupSection.style.display = 'none';
            break;
        case 'closeup-1':
        case 'closeup-2':
        case 'closeup-3':
            const closeupNumber = currentStep.split('-')[1];
            photoTitle.textContent = `Hail Hit Closeup ${closeupNumber}`;
            photoIcon.textContent = '🔍';
            photoInstructions.textContent = `Take a closeup photo of a hail hit within the test square. Choose the most representative or severe damage.`;
            closeupSection.style.display = 'block';
            break;
    }
    
    // Update status
    const statusBadge = photoStatus.querySelector('.status-badge');
    if (isStepCompleted(currentStep)) {
        statusBadge.textContent = 'Completed';
        statusBadge.className = 'status-badge completed';
    } else {
        statusBadge.textContent = 'Pending';
        statusBadge.className = 'status-badge pending';
    }
}

function isStepCompleted(step) {
    switch (step) {
        case 'test-square':
            return testSquarePhoto !== null;
        case 'closeup-1':
        case 'closeup-2':
        case 'closeup-3':
            const closeupNumber = parseInt(step.split('-')[1]);
            return closeupPhotos[closeupNumber - 1] !== undefined;
        default:
            return false;
    }
}

function updateProgress() {
    const totalSteps = 4; // test-square, closeup-1, closeup-2, closeup-3
    let currentStepNumber = 1;
    
    switch (currentStep) {
        case 'test-square':
            currentStepNumber = 1;
            break;
        case 'closeup-1':
            currentStepNumber = 2;
            break;
        case 'closeup-2':
            currentStepNumber = 3;
            break;
        case 'closeup-3':
            currentStepNumber = 4;
            break;
    }
    
    const progress = (currentStepNumber / totalSteps) * 100;
    progressFill.style.width = `${progress}%`;
    progressText.textContent = `Step ${currentStepNumber} of ${totalSteps}`;
}

function updateChecklist() {
    const checklistItems = document.querySelectorAll('.checklist-item');
    checklistItems.forEach(item => {
        const step = item.dataset.photo;
        const statusIcon = item.querySelector('.checklist-status');
        
        item.classList.remove('current', 'completed', 'pending');
        
        if (step === currentStep) {
            item.classList.add('current');
            statusIcon.textContent = '📷';
        } else if (isStepCompleted(step)) {
            item.classList.add('completed');
            statusIcon.textContent = '✅';
        } else {
            item.classList.add('pending');
            statusIcon.textContent = '⏳';
        }
    });
}

function updateCloseupSelection() {
    closeupSelection.innerHTML = '<p style="text-align: center; color: #666;">Take closeup photos of the most representative hail hits within the test square.</p>';
}

function openCamera() {
    // For mobile devices, use file input with camera capture
    if (isMobile()) {
        fileInput.click();
    } else {
        // For desktop, show file picker
        fileInput.click();
    }
}

function isMobile() {
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
}

function handleFileSelect(event) {
    const file = event.target.files[0];
    if (file) {
        const reader = new FileReader();
        reader.onload = function(e) {
            displayPhotoPreview(e.target.result);
        };
        reader.readAsDataURL(file);
    }
}

function displayPhotoPreview(imageData) {
    if(!HailSlopes.active()){alert('Choose or add a roof slope before taking test-square photos.');return;}
    // Hide camera preview, show photo preview
    cameraPreview.style.display = 'none';
    photoActions.style.display = 'block';
    
    // Display the captured photo
    photoPreview.innerHTML = `<img src="${imageData}" alt="Captured photo">`;
    
    // Store the photo data based on current step
    switch (currentStep) {
        case 'test-square':
            testSquarePhoto = imageData;
            break;
        case 'closeup-1':
            closeupPhotos[0] = imageData;
            break;
        case 'closeup-2':
            closeupPhotos[1] = imageData;
            break;
        case 'closeup-3':
            closeupPhotos[2] = imageData;
            break;
    }
    const slope=HailSlopes.active(),step=photoTitle.textContent;
    window.InspectionStore?.recordPhoto('Hail documentation', slope.id==='legacy'?step:`${slope.name} · ${step}`, imageData, {id:HailSlopes.photoId(step),hailSlopeId:slope.id==='legacy'?undefined:slope.id,hailStep:step});
    
    // Update UI
    updateStepDisplay();
    updateChecklist();
}

function retakePhoto() {
    // Reset photo capture
    photoActions.style.display = 'none';
    cameraPreview.style.display = 'block';
    
    // Clear stored photo
    switch (currentStep) {
        case 'test-square':
            testSquarePhoto = null;
            break;
        case 'closeup-1':
            closeupPhotos[0] = undefined;
            break;
        case 'closeup-2':
            closeupPhotos[1] = undefined;
            break;
        case 'closeup-3':
            closeupPhotos[2] = undefined;
            break;
    }
    window.InspectionStore?.removePhoto('Hail documentation', photoTitle.textContent, HailSlopes.photoId(photoTitle.textContent));
    
    // Update UI
    updateStepDisplay();
    updateChecklist();
    
    // Reset file input
    fileInput.value = '';
}

function confirmPhoto() {
    // Show AI analysis
    showAIAnalysis();
}

function showAIAnalysis() {
    aiAnalysis.style.display = 'block';
    aiLoading.style.display = 'block';
    aiResults.style.display = 'none';
    
    // Update status to analyzing
    const statusBadge = photoStatus.querySelector('.status-badge');
    statusBadge.textContent = 'Analyzing';
    statusBadge.className = 'status-badge analyzing';
    
    // Simulate AI analysis
    setTimeout(() => {
        analyzePhotoWithAI();
    }, 2000);
}

async function analyzePhotoWithAI() {
    try {
        // Check if API key is configured
        if (!isAPIKeyConfigured()) {
            // Show API setup prompt
            showAPISetupPrompt();
            return;
        }
        
        // Get the current photo data
        let photoData = null;
        switch (currentStep) {
            case 'test-square':
                photoData = testSquarePhoto;
                break;
            case 'closeup-1':
                photoData = closeupPhotos[0];
                break;
            case 'closeup-2':
                photoData = closeupPhotos[1];
                break;
            case 'closeup-3':
                photoData = closeupPhotos[2];
                break;
        }
        
        if (!photoData) {
            throw new Error('No photo data available for analysis');
        }
        
        // Resize image for API efficiency
        // Preserve fine chalk detail in closeup photographs.
        const resizedImageData = await resizeImageForAPI(photoData, 1600, 1600);
        
        // Call ChatGPT API with specialized prompts
        const analysisResults = await analyzeHailDamageWithChatGPT(resizedImageData, currentStep);
        displayAIResults(analysisResults);
        
    } catch (error) {
        console.error('AI Analysis Error:', error);
        
        // Show error message instead of fake data
        const errorMessage = `
            <div class="ai-error">
                <h4>⚠️ AI Analysis Error</h4>
                <p>Unable to analyze photo: ${error.message}</p>
                <p>Please check your API key configuration and try again.</p>
                <div class="ai-actions">
                    <button class="action-btn secondary" onclick="retakePhoto()">Retake Photo</button>
                    <button class="action-btn primary" onclick="proceedToNextStep()">Continue</button>
                </div>
            </div>
        `;
        
        aiResults.innerHTML = errorMessage;
        aiAnalysis.style.display = 'block';
    }
}

// Specialized ChatGPT analysis for hail damage
async function analyzeHailDamageWithChatGPT(imageData, step) {
    if (!isAPIKeyConfigured()) {
        throw new Error('API key not configured. Please provide your ChatGPT API key.');
    }

    const apiKey = getAPIKey();
    const { mediaType, base64Data } = parseDataUrl(imageData);
    
    let prompt = '';
    
    if (step === 'test-square') {
        prompt = `Review visible features in this test square photo for roof inspection purposes. Please evaluate:

1. Test Square Quality:
   - Are all four marked corners of the 10'x10' test square visible in the photo?
   - A normal oblique/roof-angle photograph is expected and acceptable. Do NOT require an overhead or perpendicular-to-roof photo.
   - Four visible corner marks (chalk ticks, short lines, or corner identifiers) are sufficient. Do NOT require a closed chalk perimeter or continuous boundary lines.
   - If all four corners are visible and the candidate hits can be seen, treat the test square as adequately documented even if perspective makes it appear trapezoidal.

2. Photo Quality:
   - Is the image clear and in focus?
   - Is the lighting adequate for hail damage inspection?
   - Is the roof surface clearly visible?

3. Visible Features (not a damage determination):
   - Are there visible localized indentations or areas of granule loss within the test square?
   - Can you identify circular or oval indentations?
   - Are there signs of granule loss around impact points?
   - Describe visible surface changes only; softness or bruising cannot be established from a still photo.

First read any legible inspector chalk annotations. Treat slope labels such as "B" (back slope), "F" (front slope), "L" (left), and "R" (right) as context labels — never as damage marks. Treat an annotation such as "H=10+" or "H 10+" as the inspector's documented lower-bound count, meaning "at least 10 hail hits," not an exact count and not a chalk circle. When that notation is clearly legible, preserve it verbatim in "inspectorHailNotation", set "countBasis" to "inspector_notation", and set "circledHailHitCount" to its numeric lower bound. Do not replace that documented lower bound with an invented exact total.

Otherwise, make a conservative count of only distinct, fully visible candidate hits that are individually circled in chalk and lie within the area defined by the four marked corners. Before returning the count, enumerate the marks from top to bottom, left to right. Count a mark only once.

Exclude partial circles clipped by any image edge; chalk labels, numbers, arrows, corner ticks, lines, strokes, and loops that do not clearly surround a candidate impact. Do not infer extra hits from ordinary shingle texture, shadows, granule variation, or unmarked impacts. Do not count a partial chalk arc unless it clearly encloses one visible candidate impact within the frame. If an exact count cannot be made confidently, set "countConfidence" to "low" and use the conservative lower count, not an estimate. Only set "hailDamageDetected" to true when one or more clear, reviewable chalk-marked candidate hits are visible. Do not recommend an overhead shot, a closed outline, or continuous boundary lines. Only recommend a retake if fewer than four corner marks, the marked candidate hits, or the roof surface are not visible.

4. Test Square Setup:
   - Is the test square properly positioned?
   - Are the boundaries clearly marked?
   - Is the area representative of the roof condition?

5. Recommendations:
   - What improvements could be made for better inspection?
   - Should the photo be retaken?

Please respond in JSON format with the following structure:
{
  "overallQuality": "good" | "needs_improvement" | "poor",
  "confidence": number (0-100),
  "testSquareQuality": "excellent" | "good" | "fair" | "poor",
  "fourCornersVisible": boolean,
  "hailDamageDetected": boolean,
  "circledHailHitCount": number,
  "countBasis": "counted_circles" | "inspector_notation",
  "inspectorHailNotation": "exact chalk text such as H=10+, or null",
  "countConfidence": "high" | "medium" | "low",
  "countedMarkLocations": ["short location for each counted circle, in top-to-bottom then left-to-right order"],
  "damageSeverity": "none" | "light" | "moderate" | "severe",
  "issues": [
    {
      "type": "test_square" | "hail_damage" | "clarity" | "lighting" | "composition" | "technical",
      "message": "Description of the issue",
      "severity": "low" | "medium" | "high"
    }
  ],
  "recommendations": [
    "Specific recommendation text"
  ],
  "shouldRetake": boolean
}

Respond with ONLY the raw JSON object. Do not use a markdown code fence or include any explanatory text before or after the JSON.`;
    } else {
        // Closeup photo analysis
        prompt = `Review visible features in this close-up photo for roof inspection purposes. Please evaluate:

1. Hail Hit Visibility:
   - Is a chalk-marked candidate hit visible?
   - Can you see the impact damage clearly?
   - Is the hail hit properly marked/circled?

2. Photo Quality:
   - Is the image clear and in focus?
   - Is the lighting adequate for damage assessment?
   - Is the hail hit properly framed?

3. Visible Features (not a damage determination):
   - What visible features, if any, are potentially consistent with hail damage? Consider other possible explanations without determining cause.
   - Describe the visible extent of surface changes, not damage severity or cause.
   - Are there signs of granule loss?
   - Describe visible surface changes only; softness or bruising cannot be established from a still photo.

First inspect specifically for chalk. On gray shingles, white chalk can be faint, powdery, partial, or an incomplete arc—not necessarily a bright, fully closed circle. A clearly intentional partial white chalk loop or arc around a localized candidate impact counts as a visible marking. Do not confuse ordinary granule variation, seams, shadows, or texture with a chalk mark. The legacy fields hailHitVisible and hailHitGenuine describe candidate features only, never confirmed hail damage. Only set them true when a distinct candidate impact is marked in chalk and the mark points to reviewable impact evidence. If no chalk mark or candidate hit is visible, set "chalkMarkingVisible", "hailHitVisible", and "hailHitGenuine" to false and "damageSeverity" to "none".

4. Damage Characteristics:
   - Circular or oval indentation?
   - Size of the impact?
   - Depth of the damage?
   - Surrounding granule condition?

5. Recommendations:
   - What improvements could be made for better inspection?
   - Should the photo be retaken?

Please respond in JSON format with the following structure:
{
  "overallQuality": "good" | "needs_improvement" | "poor",
  "confidence": number (0-100),
  "chalkMarkingVisible": boolean,
  "hailHitVisible": boolean,
  "hailHitGenuine": boolean,
  "damageSeverity": "none" | "light" | "moderate" | "severe",
  "damageCharacteristics": {
    "circular": boolean,
    "granuleLoss": boolean,
    "bruising": boolean,
    "size": "small" | "medium" | "large"
  },
  "issues": [
    {
      "type": "hail_hit" | "damage" | "clarity" | "lighting" | "composition" | "technical",
      "message": "Description of the issue",
      "severity": "low" | "medium" | "high"
    }
  ],
  "recommendations": [
    "Specific recommendation text"
  ],
  "shouldRetake": boolean
}`;
    }

    try {
        prompt += '\nMANDATORY INTERPRETATION: This is visual documentation, not a diagnosis or final damage determination. Describe observable shape, texture, granule distribution and markings. Chalk circles and annotations are inspector markings, not proof of hail. Where visible evidence warrants it, say "potentially consistent with hail damage" or "potential hail damage"; never confirm hail causation or rule out damage from a photo. All free-text issues and recommendations must follow this rule. The inspector decides cause and damage. Legacy boolean field names hailDamageDetected and hailHitGenuine mean candidate features requiring inspector review, NOT confirmed causation. Confidence is photo/observation confidence, not certainty of hail causation. Do not assess softness, tactile bruising or hidden damage from a still image.';
        console.log('API_CONFIG.MODEL:', API_CONFIG.MODEL);
        console.log('API Key configured:', isAPIKeyConfigured());
        console.log('API Key length:', apiKey ? apiKey.length : 'No key');
        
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
        console.log('API Response:', data);
        const analysisText = getAITextContent(data);
        console.log('Analysis Text:', analysisText);
        
        // Models sometimes wrap valid JSON in a code fence or a brief sentence.
        // Extract the JSON object before deciding the response is unusable.
        try {
            const analysis = parseStructuredAnalysis(analysisText);
            return validateHailAnalysis(analysis, step);
        } catch (parseError) {
            // Do not infer a hail finding from prose.
            return parseTextResponse(analysisText, step);
        }

    } catch (error) {
        console.error('OpenAI API Error:', error);
        throw error;
    }
}

function parseStructuredAnalysis(text) {
    const fencedJson = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    const candidate = fencedJson ? fencedJson[1] : text;
    const objectMatch = candidate.match(/\{[\s\S]*\}/);

    if (!objectMatch) {
        throw new Error('No JSON object found in AI response');
    }

    return JSON.parse(objectMatch[0]);
}

function validateHailAnalysis(analysis, step) {
    if (step !== 'test-square') {
        analysis.damageSeverity = String(analysis.damageSeverity || '').toLowerCase();
        analysis.chalkMarkingVisible = normalizeBoolean(analysis.chalkMarkingVisible);
        analysis.hailHitVisible = normalizeBoolean(analysis.hailHitVisible);
        analysis.hailHitGenuine = normalizeBoolean(analysis.hailHitGenuine);
        const validChalkMarking = typeof analysis.chalkMarkingVisible === 'boolean';
        const validVisibility = typeof analysis.hailHitVisible === 'boolean';
        const validGenuine = typeof analysis.hailHitGenuine === 'boolean';
        const validSeverity = ['none', 'light', 'moderate', 'severe'].includes(analysis.damageSeverity);
        const contradictoryFinding = analysis.hailHitGenuine === true &&
            (analysis.chalkMarkingVisible === false || analysis.hailHitVisible === false || analysis.damageSeverity === 'none');

        return !validChalkMarking || !validVisibility || !validGenuine || !validSeverity || contradictoryFinding
            ? unverifiedCloseupAnalysis()
            : analysis;
    }

    analysis.hailDamageDetected = normalizeBoolean(
        analysis.hailDamageDetected ?? analysis.hailDetected ?? analysis.hailDamage
    );
    // Accept the previous field name too, but store one authoritative count.
    const rawCount = analysis.circledHailHitCount ?? analysis.hailHitCount ?? analysis.hailHits;
    const countText = String(rawCount ?? '').trim();
    analysis.circledHailHitCount = /^\d+\s*\+$/.test(countText)
        ? Number.parseInt(countText, 10)
        : Number(rawCount);
    analysis.countBasis = String(analysis.countBasis || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    analysis.inspectorHailNotation = typeof analysis.inspectorHailNotation === 'string'
        ? analysis.inspectorHailNotation.trim()
        : null;
    analysis.countConfidence = String(analysis.countConfidence || '').toLowerCase();
    analysis.countedMarkLocations = Array.isArray(analysis.countedMarkLocations)
        ? analysis.countedMarkLocations.filter(location => typeof location === 'string' && location.trim())
        : [];
    analysis.damageSeverity = String(analysis.damageSeverity || analysis.severity || '').toLowerCase();
    analysis.testSquareQuality = String(analysis.testSquareQuality || '').toLowerCase();

    // Normalize common model wording without turning prose into a hail finding.
    if (analysis.damageSeverity.includes('minor')) analysis.damageSeverity = 'light';
    if (analysis.damageSeverity.includes('medium')) analysis.damageSeverity = 'moderate';
    if (analysis.damageSeverity.includes('major')) analysis.damageSeverity = 'severe';
    if (analysis.damageSeverity.includes('moderate')) analysis.damageSeverity = 'moderate';
    if (analysis.damageSeverity.includes('severe')) analysis.damageSeverity = 'severe';
    if (analysis.damageSeverity.includes('light')) analysis.damageSeverity = 'light';

    if (['inspection_notation', 'inspector_annotation', 'chalk_notation', 'documented_notation'].includes(analysis.countBasis)) {
        analysis.countBasis = 'inspector_notation';
    }
    if (analysis.countConfidence.includes('high')) analysis.countConfidence = 'high';
    else if (analysis.countConfidence.includes('medium')) analysis.countConfidence = 'medium';
    else if (analysis.countConfidence.includes('low')) analysis.countConfidence = 'low';

    const notationLowerBound = (analysis.inspectorHailNotation || '').match(/(\d+)\s*\+/);
    if (notationLowerBound) {
        analysis.countBasis = 'inspector_notation';
        analysis.circledHailHitCount = Number.parseInt(notationLowerBound[1], 10);
    }

    // Newer prompts ask for an audit trail, but a valid older model response
    // should still be shown as provisional rather than discarded wholesale.
    if (!analysis.countBasis) {
        analysis.countBasis = /^h\s*=?\s*\d+\s*\+$/i.test(analysis.inspectorHailNotation || '')
            ? 'inspector_notation'
            : 'counted_circles';
        analysis.countAuditIncomplete = true;
    }
    if (!analysis.countConfidence) {
        analysis.countConfidence = 'low';
        analysis.countAuditIncomplete = true;
    }

    const validDetection = typeof analysis.hailDamageDetected === 'boolean';
    const validCount = Number.isInteger(analysis.circledHailHitCount) && analysis.circledHailHitCount >= 0;
    const validCountBasis = ['counted_circles', 'inspector_notation'].includes(analysis.countBasis);
    const validInspectorNotation = analysis.countBasis !== 'inspector_notation' ||
        /\d+\s*\+/.test(analysis.inspectorHailNotation || '');
    const validCountConfidence = ['high', 'medium', 'low'].includes(analysis.countConfidence);
    const validCountLocations = analysis.countBasis === 'inspector_notation'
        ? true
        : analysis.countedMarkLocations.length === 0 || analysis.countedMarkLocations.length === analysis.circledHailHitCount;
    const validSeverity = ['none', 'light', 'moderate', 'severe'].includes(analysis.damageSeverity);
    const contradictoryFinding = analysis.hailDamageDetected === true &&
        (analysis.circledHailHitCount === 0 || analysis.damageSeverity === 'none');
    const contradictoryNegative = analysis.hailDamageDetected === false &&
        (analysis.circledHailHitCount !== 0 || analysis.damageSeverity !== 'none');

    if (!validDetection || !validCount || !validCountBasis || !validInspectorNotation || !validCountConfidence || !validCountLocations || !validSeverity || contradictoryFinding || contradictoryNegative) {
        return unverifiedHailAnalysis(analysis);
    }

    if (analysis.countBasis === 'counted_circles' && analysis.countedMarkLocations.length === 0) {
        analysis.countAuditIncomplete = true;
    }

    return analysis;
}

function normalizeBoolean(value) {
    if (value === true || value === false) return value;
    if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase();
        if (/^(true|yes|detected)$/i.test(normalized)) return true;
        if (/^(false|no|not detected)$/i.test(normalized)) return false;
    }
    return value;
}

function escapeHtml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// Never guess a hail finding from unstructured model text.
function parseTextResponse(text, step) {
    if (step === 'test-square') {
        return unverifiedHailAnalysis(text);
    }

    return unverifiedCloseupAnalysis();
}

function unverifiedHailAnalysis(source) {
    const sourceText = typeof source === 'string' ? source : JSON.stringify(source || {});
    const visualObservations = [];

    if (/(full|entire|complete).{0,40}(test square|square)|(test square|square).{0,40}(full|entire|complete)/i.test(sourceText)) {
        visualObservations.push('The full test-square area appears to be shown.');
    }
    if (/(chalk.{0,40}(circle|circled|mark)|(?:circle|circled|mark).{0,40}chalk)/i.test(sourceText)) {
        visualObservations.push('Chalk circles or markings are visible around candidate areas.');
    }
    if (/\d+\s*\+/.test(sourceText)) {
        visualObservations.push('A chalk count notation with a lower-bound (+) marker is visible.');
    }

    return {
        analysisUnavailable: true,
        overallQuality: 'needs_improvement',
        confidence: null,
        testSquareQuality: 'unverified',
        hailDamageDetected: null,
        circledHailHitCount: null,
        damageSeverity: null,
        visualObservations,
        responseDetail: sourceText.trim().slice(0, 1200),
        issues: [],
        recommendations: ['Review the captured chalk markings before recording a hail finding.'],
        shouldRetake: false
    };
}

function unverifiedCloseupAnalysis() {
    return {
        analysisUnavailable: true,
        overallQuality: 'needs_improvement',
        confidence: null,
        chalkMarkingVisible: null,
        hailHitVisible: null,
        hailHitGenuine: null,
        damageSeverity: null,
        issues: [],
        recommendations: ['Retake the closeup with the candidate hit clearly circled in chalk.'],
        shouldRetake: false
    };
}

function displayAIResults(results) {
    aiLoading.style.display = 'none';
    aiResults.style.display = 'block';
    
    let html = '<div class="ai-analysis-content"><p>AI visual observations only. Potential hail damage is not a confirmed finding. The inspector makes the final damage and cause determination.</p>';
    
    // Show API error if present
    if (results.apiError) {
        html += `<div class="api-error">
            <h4>⚠️ API Error</h4>
            <p>${results.apiError}</p>
            <p><small>No hail determination was recorded.</small></p>
        </div>`;
    }
    
    if (results.analysisUnavailable) {
        html += `<div class="quality-indicator quality-warning">
            <h4>Hail assessment needs additional detail</h4>
            <p>No hail finding was recorded because the response could not be verified.</p>
        </div>`;
    } else {
        // This is an automated observation, not a final claim determination.
        const qualityClass = results.overallQuality === 'good' ? 'quality-good' : 'quality-warning';
        const qualityText = results.overallQuality === 'good' ? 'Good' :
                           results.overallQuality === 'poor' ? 'Poor' : 'Needs Improvement';

        html += `<div class="quality-indicator ${qualityClass}">
            <h4>Photo Quality: ${qualityText}</h4>
            <p>Automated observation confidence: ${results.confidence}%</p>
        </div>`;
    }
    
    // Test square analysis
    if (results.analysisUnavailable && results.testSquareQuality !== undefined) {
        html += `<div class="test-square-analysis test-square-poor">
            <h4>Test Square Review</h4>
            <p>Unable to verify a hail-damage assessment from this upload.</p>
            ${results.visualObservations?.length ? `<div class="visual-observations"><strong>Automated visual observations</strong><ul>${results.visualObservations.map(observation => `<li>${observation}</li>`).join('')}</ul></div>` : ''}
            ${results.responseDetail ? `<details class="analysis-response-detail"><summary>Analysis response details</summary><pre>${escapeHtml(results.responseDetail)}</pre></details>` : ''}
        </div>`;
    } else if (results.analysisUnavailable && results.hailHitVisible !== undefined) {
        html += `<div class="test-square-analysis test-square-poor">
            <h4>Close-up visual review</h4>
            <p>Unable to verify a marked hail hit from this upload.</p>
            <p>Retake the photo with the candidate hit circled in chalk.</p>
        </div>`;
    } else if (results.testSquareQuality !== undefined) {
        const testSquareClass = results.testSquareQuality === 'excellent' || results.testSquareQuality === 'good' ? 'test-square-good' : 'test-square-poor';
        html += `<div class="test-square-analysis ${testSquareClass}">
            <h4>📏 Test Square Analysis</h4>
            <p>Test Square Quality: ${results.testSquareQuality.charAt(0).toUpperCase() + results.testSquareQuality.slice(1)}</p>
            ${typeof results.fourCornersVisible === 'boolean' ? `<p>Four marked test-square corners visible: ${results.fourCornersVisible ? 'Yes' : 'No'}</p>` : ''}
            <p>Automated observation</p>
            <p>${results.hailDamageDetected ? 'Potential hail damage: marked features are potentially consistent with hail damage; inspector review required.' : 'No clear candidate features identified in this photo. This does not rule out damage.'}</p>
            <p>${results.countBasis === 'inspector_notation'
                ? `Inspector hail notation: ${results.inspectorHailNotation} (at least ${results.circledHailHitCount} inspector-reported marks)`
                : `Circled candidate marks in test square: ${results.circledHailHitCount}`}</p>
            <p>Count confidence: ${results.countConfidence.charAt(0).toUpperCase() + results.countConfidence.slice(1)} — verify against the photo.</p>
            ${results.countAuditIncomplete ? '<p>Count audit is incomplete; review the photo before recording the count.</p>' : ''}
        </div>`;
    } else if (results.hailHitVisible !== undefined) {
        const markedHailHit = results.chalkMarkingVisible && results.hailHitVisible && results.hailHitGenuine;
        html += `<div class="test-square-analysis ${markedHailHit ? 'test-square-good' : 'test-square-poor'}">
            <h4>Close-up visual review</h4>
            <p>Automated observation</p>
            <p>Chalk marking visible: ${results.chalkMarkingVisible ? 'Yes' : 'No'}</p>
            <p>Marked candidate feature visible: ${markedHailHit ? 'Yes' : 'No'}</p>
            <p>${markedHailHit ? 'Potential hail damage: visible features are potentially consistent with hail damage; inspector review required.' : 'No clear marked candidate feature identified. This does not rule out damage.'}</p>
        </div>`;
    }
    
    
    
    // Issues
    if (results.issues && results.issues.length > 0) {
        html += '<div class="issues-section"><h4>Visible features and photo limitations:</h4><ul>';
        results.issues.forEach(issue => {
            const severityClass = issue.severity === 'high' ? 'issue-error' : 
                                 issue.severity === 'medium' ? 'issue-warning' : 'issue-info';
            html += `<li class="${severityClass}">
                <strong>${['hail_damage','hail_hit','damage'].includes(issue.type) ? 'Potential hail damage / visible feature' : issue.type.charAt(0).toUpperCase() + issue.type.slice(1).replace('_', ' ')}:</strong> ${issue.message}
            </li>`;
        });
        html += '</ul></div>';
    }
    
    // Recommendations
    if (results.recommendations && results.recommendations.length > 0) {
        html += '<div class="recommendations-section"><h4>Recommendations:</h4><ul>';
        results.recommendations.forEach(rec => {
            html += `<li>${rec}</li>`;
        });
        html += '</ul></div>';
    }
    
    // Action buttons based on analysis
    const shouldRetake = results.shouldRetake || results.overallQuality === 'poor';
    
    if (results.overallQuality === 'good' && !shouldRetake) {
        html += '<div class="ai-actions"><button class="action-btn primary" onclick="proceedToNextStep()">Continue to Next Step</button></div>';
    } else {
        html += '<div class="ai-actions">';
        html += '<button class="action-btn secondary" onclick="retakePhoto()">Retake Photo</button>';
        html += '<button class="action-btn primary" onclick="proceedToNextStep()">Continue</button>';
        html += '</div>';
    }
    
    html += '</div>';
    
    aiResults.innerHTML = html;
    
    // Update status
    const statusBadge = photoStatus.querySelector('.status-badge');
    if (results.overallQuality === 'good' && !shouldRetake) {
        statusBadge.textContent = 'Completed';
        statusBadge.className = 'status-badge completed';
    } else {
        statusBadge.textContent = 'Issues Found';
        statusBadge.className = 'status-badge analyzing';
    }
}

function proceedToNextStep() {
    // Hide AI analysis
    aiAnalysis.style.display = 'none';
    
    // Move to next step
    switch (currentStep) {
        case 'test-square':
            currentStep = 'closeup-1';
            break;
        case 'closeup-1':
            currentStep = 'closeup-2';
            break;
        case 'closeup-2':
            currentStep = 'closeup-3';
            break;
        case 'closeup-3':
            // All steps completed
            allStepsCompleted();
            return;
    }
    
    // Reset photo capture UI
    photoActions.style.display = 'none';
    cameraPreview.style.display = 'block';
    aiAnalysis.style.display = 'none';
    fileInput.value = '';
    
    // Update displays
    updateStepDisplay();
    updateProgress();
    updateChecklist();
}

function allStepsCompleted() {
    // Enable next button
    nextBtn.disabled = false;
    nextBtn.innerHTML = '<span class="btn-text">Next slope / finish</span><span class="btn-icon">→</span>';
    
    // Show completion message
    alert('This slope’s test-square photo steps are complete. Continue to the next slope or review remaining slopes above.');
}

function switchCamera() {
    // This would switch between front/back camera on mobile
    // For now, just show a message
    alert('Camera switching functionality will be implemented for mobile devices.');
}

function goBack() {
    // Move to previous step
    switch (currentStep) {
        case 'test-square':
            // Go back to roof accessories
            window.location.href = 'roof-accessories.html';
            return;
        case 'closeup-1':
            currentStep = 'test-square';
            break;
        case 'closeup-2':
            currentStep = 'closeup-1';
            break;
        case 'closeup-3':
            currentStep = 'closeup-2';
            break;
    }
    
    // Reset UI
    photoActions.style.display = 'none';
    cameraPreview.style.display = 'block';
    aiAnalysis.style.display = 'none';
    fileInput.value = '';
    
    // Update displays
    updateStepDisplay();
    updateProgress();
    updateChecklist();
}

function proceedToNext() {
    if (nextBtn.disabled) {
        return;
    }
    
    // Navigate to insured interview
    HailSlopes.next();
}

function showAPISetupPrompt() {
    const setupPrompt = document.createElement('div');
    setupPrompt.className = 'api-setup-prompt';
    setupPrompt.innerHTML = `
        <div class="prompt-content">
            <h3>🔑 API Key Required</h3>
            <p>To enable AI photo analysis, you need to configure your ChatGPT API key.</p>
            <div class="prompt-actions">
                <button class="action-btn primary" onclick="goToAPISetup()">Setup API Key</button>
            </div>
        </div>
    `;
    
    // Add to page
    document.body.appendChild(setupPrompt);
    
    // Add styles
    const style = document.createElement('style');
    style.textContent = `
        .api-setup-prompt {
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: rgba(0,0,0,0.8);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 1000;
        }
        
        .prompt-content {
            background: white;
            padding: 2rem;
            border-radius: 15px;
            text-align: center;
            max-width: 400px;
            margin: 1rem;
        }
        
        .prompt-content h3 {
            margin: 0 0 1rem 0;
            color: #2c3e50;
        }
        
        .prompt-content p {
            margin: 0 0 1.5rem 0;
            color: #666;
        }
        
        .prompt-actions {
            display: flex;
            gap: 1rem;
            justify-content: center;
        }
        
        @media (max-width: 480px) {
            .prompt-actions {
                flex-direction: column;
            }
            
            .action-btn {
                width: 100%;
            }
        }
    `;
    document.head.appendChild(style);
}

function goToAPISetup() {
    window.location.href = 'api-setup.html';
}

function proceedWithoutAPI() {
    // Remove the prompt
    const prompt = document.querySelector('.api-setup-prompt');
    if (prompt) {
        prompt.remove();
    }
    
    // Show error message instead of fake data
    const errorMessage = `
        <div class="ai-error">
            <h4>⚠️ AI Analysis Required</h4>
            <p>Real AI analysis is required for accurate hail damage assessment.</p>
            <p>Please configure your ChatGPT API key to continue.</p>
            <div class="ai-actions">
                <button class="action-btn primary" onclick="goToAPISetup()">Setup API Key</button>
            </div>
        </div>
    `;
    
    aiResults.innerHTML = errorMessage;
    aiAnalysis.style.display = 'block';
}

// Add CSS for AI analysis results
const style = document.createElement('style');
style.textContent = `
    .ai-analysis-content {
        padding: 1rem 0;
    }
    
    .quality-indicator {
        padding: 1rem;
        border-radius: 8px;
        margin-bottom: 1rem;
        text-align: center;
    }
    
    .quality-good {
        background: #e8f5e8;
        border: 2px solid #4CAF50;
        color: #2e7d32;
    }
    
    .quality-warning {
        background: #fff3e0;
        border: 2px solid #ff9800;
        color: #e65100;
    }
    
    .issues-section, .recommendations-section {
        margin-bottom: 1rem;
    }
    
    .issues-section h4, .recommendations-section h4 {
        margin: 0 0 0.5rem 0;
        color: #2c3e50;
    }
    
    .issues-section ul, .recommendations-section ul {
        margin: 0;
        padding-left: 1.5rem;
    }
    
    .issues-section li {
        margin-bottom: 0.5rem;
        padding: 0.5rem;
        border-radius: 4px;
    }
    
    .issue-error {
        background: #ffebee;
        color: #c62828;
        border-left: 4px solid #f44336;
    }
    
    .issue-warning {
        background: #fff8e1;
        color: #f57c00;
        border-left: 4px solid #ff9800;
    }
    
    .issue-info {
        background: #edf5ee;
        color: #1565c0;
        border-left: 4px solid #2f6b4f;
    }
    
    .recommendations-section li {
        background: #f0f8ff;
        color: #1565c0;
        border-left: 4px solid #2f6b4f;
        padding: 0.5rem;
        border-radius: 4px;
        margin-bottom: 0.5rem;
    }
    
    .ai-actions {
        display: flex;
        gap: 1rem;
        justify-content: center;
        margin-top: 1.5rem;
    }
    
    @media (max-width: 480px) {
        .ai-actions {
            flex-direction: column;
        }
        
        .ai-actions .action-btn {
            width: 100%;
        }
    }
`;
document.head.appendChild(style);
