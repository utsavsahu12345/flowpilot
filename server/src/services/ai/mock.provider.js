/** Deterministic provider for tests/offline demos: turns the top issues into suggestions. */
const CAT_MAP = { seo: 'seo', performance: 'speed', accessibility: 'accessibility', technical: 'technical' };

export const mockProvider = {
  name: 'mock',
  model: 'mock-rule-based',
  async suggest(compact) {
    const suggestions = compact.issues.slice(0, 8).map((i) => ({
      category: CAT_MAP[i.category] || 'technical',
      priority: i.severity,
      title: `Fix: ${i.title}`,
      detail: `The audit found: ${i.found}. Address this to improve your ${i.category} score.`,
      impact: `Raises the ${i.category} category score.`,
    }));
    if (suggestions.length < 3) {
      suggestions.push({
        category: 'content',
        priority: 'low',
        title: 'Keep content fresh',
        detail: 'Publish new, useful pages regularly and keep existing ones up to date.',
        impact: 'Helps search engines and returning visitors.',
      });
    }
    return {
      summary: `Overall score ${compact.overallScore}/100 (${compact.grade}). ${compact.issues.length} issues found.`,
      suggestions,
    };
  },
};
