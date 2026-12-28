import { GoogleGenerativeAI } from '@google/generative-ai';

const DEFAULT_TEXT_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-2.5-flash',
];

const DEFAULT_VISION_MODELS = [
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash',
];

/**
 * Server-side proxy for all Google Gemini AI requests.
 * Keeps GEMINI_API_KEY strictly on the server so it is never bundled into client JS.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim().replace(/^['"]|['"]$/g, '');
  if (!apiKey) {
    return res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
  }

  const { action = 'generate', prompt, systemInstruction, base64Image, mimeType, text, targetLang, models } = req.body || {};

  const genAI = new GoogleGenerativeAI(apiKey);

  try {
    if (action === 'vision') {
      if (!prompt || !base64Image) {
        return res.status(400).json({ error: 'prompt and base64Image are required for vision action.' });
      }
      const modelsToTry = Array.isArray(models) && models.length ? models : DEFAULT_VISION_MODELS;
      const imagePart = { inlineData: { data: base64Image, mimeType: mimeType || 'image/jpeg' } };

      for (const modelName of modelsToTry) {
        try {
          const model = genAI.getGenerativeModel({ model: modelName });
          const result = await model.generateContent([prompt, imagePart]);
          const responseText = result.response.text();
          if (responseText && responseText.trim().length > 0) {
            return res.status(200).json({ text: responseText });
          }
        } catch (err) {
          console.warn(`Gemini Vision error (${modelName}):`, err.message?.slice(0, 80));
        }
      }
      return res.status(502).json({ error: 'All Gemini Vision models failed.' });
    }

    if (action === 'translate') {
      if (!text) {
        return res.status(400).json({ error: 'text is required for translate action.' });
      }
      const langName = targetLang === 'kn' ? 'Kannada' : targetLang === 'hi' ? 'Hindi' : 'English';
      const translatePrompt = prompt ||
        `Translate the following agricultural advisory text into ${langName}. Keep technical terms like chemical names as-is. Return ONLY the translated text, no explanation:\n\n${text}`;

      const model = genAI.getGenerativeModel({ model: 'gemini-3.5-flash-lite' });
      const result = await model.generateContent(translatePrompt);
      const translated = result.response.text();
      if (!translated || translated.trim().length === 0) {
        return res.status(502).json({ error: 'Empty translation returned.' });
      }
      return res.status(200).json({ text: translated.trim() });
    }

    // Default: 'generate'
    if (!prompt) {
      return res.status(400).json({ error: 'prompt is required.' });
    }

    const modelsToTry = Array.isArray(models) && models.length ? models : DEFAULT_TEXT_MODELS;
    for (const modelName of modelsToTry) {
      let retries = 2;
      while (retries >= 0) {
        try {
          const model = genAI.getGenerativeModel({
            model: modelName,
            ...(systemInstruction ? { systemInstruction } : {}),
          });
          const result = await model.generateContent(prompt);
          const responseText = result.response.text();
          if (responseText && responseText.trim().length > 0) {
            return res.status(200).json({ text: responseText });
          }
          break;
        } catch (err) {
          if (err.message?.includes('429') && retries > 0) {
            retries--;
            await new Promise((resolve) => setTimeout(resolve, 2000));
            continue;
          }
          console.warn(`Gemini error (${modelName}):`, err.message?.slice(0, 80));
          break;
        }
      }
    }

    return res.status(502).json({ error: 'All Gemini models failed.' });
  } catch (error) {
    console.error('Gemini proxy error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
