import { GoogleGenAI } from '@google/genai';
import { env } from '../../config/env.js';
import { SUGGESTION_SCHEMA, SYSTEM_PROMPT, buildUserPrompt, normalizeSuggestions } from './prompt.js';

let client;
function getClient() {
  if (!env.GEMINI_API_KEY) {
    const err = new Error('GEMINI_API_KEY is not configured');
    err.code = 'AI_NOT_CONFIGURED';
    err.permanent = true;
    throw err;
  }
  client ||= new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  return client;
}

export const geminiProvider = {
  name: 'gemini',
  get model() {
    return env.GEMINI_MODEL;
  },
  async suggest(compact) {
    const ai = getClient();
    let response;
    try {
      response = await ai.models.generateContent({
        model: env.GEMINI_MODEL,
        contents: buildUserPrompt(compact),
        config: {
          systemInstruction: SYSTEM_PROMPT,
          responseMimeType: 'application/json',
          responseJsonSchema: SUGGESTION_SCHEMA,
          temperature: 0.3,
          maxOutputTokens: 4096,
          abortSignal: AbortSignal.timeout(60000),
        },
      });
    } catch (err) {
      const status = err.status ?? err.code;
      const e = new Error(`Gemini request failed${status ? ` (${status})` : ''}: ${err.message}`.slice(0, 500));
      e.status = typeof status === 'number' ? status : undefined;
      // 429 rate limit, 5xx and network/timeouts are transient; 400/401/403/404 are config errors.
      e.permanent = [400, 401, 403, 404].includes(e.status);
      throw e;
    }
    let parsed;
    try {
      parsed = JSON.parse(response.text);
    } catch {
      const e = new Error('Gemini returned non-JSON output');
      e.code = 'AI_BAD_OUTPUT';
      throw e;
    }
    return normalizeSuggestions(parsed);
  },
};
