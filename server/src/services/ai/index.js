import { env } from '../../config/env.js';
import { geminiProvider } from './gemini.provider.js';
import { mockProvider } from './mock.provider.js';

/** suggestionProvider interface: { name, model, suggest(compactReport) -> {summary, suggestions[]} } */
let override = null;
export function setSuggestionProvider(p) {
  override = p;
}
export function getSuggestionProvider() {
  if (override) return override;
  return env.AI_PROVIDER === 'mock' ? mockProvider : geminiProvider;
}
