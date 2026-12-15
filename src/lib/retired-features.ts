// Used on legacy product copy, scheduled messages and cached suggestions.
// Keep ordinary references to bank complaints, refunds and card purchases.
const retired = [
  /\byapily\b|\bmoney[\s_-]*hub\b|\bopen[\s_-]*banking\b/i,
  /\b(?:re)?(?:connect|link|sync|scan|import|integrat)(?:s|ed|ing|ion|ions|e|es)?\b[^.!?\n]{0,45}\bbank(?:ing|s)?\b/i,
  /\bbank(?:ing|s)?(?:\s+accounts?)?\s+(?:(?:(?:and|or)\s+)?(?:email|inbox)\b|(?:re)?(?:connect|link|sync|scan|integration|import|feed|access|transactions?|data|consent|balance|verified|verification|detection)\w*)/i,
  /\b(?:connected|linked|synced|scanned|unlimited|multiple|[0-9]+) banks?(?: accounts?)?\b/i,
  /\b(?:your|actual|sync|import|categoris[ea]|categorize|analyse|all|view|recent) (?:recurring |bank )?transactions\b/i,
  /\b(?:spending|spend|cash ?flow|income|transaction|budget) (?:analysis|insights?|intelligence|summar(?:y|ies)|alerts?|breakdown|categor(?:y|ies)|track(?:er|ing)|dashboard|overview|forecast|trends?|reports?|planner|limits?|status|history|export)\b/i,
  /\b(?:track|monitor|analyse|categorise|check|see|review|view|query) (?:all |your |my |monthly |daily )*(?:spending|income|cash ?flow|transactions|net worth)\b/i,
  /\b(?:set|manage|track|create|adjust) (?:a |your |my |monthly |category )*budgets?\b|\bannual financial report|savings challenges?\b/i,
];

export function mentionsRetiredFeature(text: string): boolean {
  const plain = text.replace(/<[^>]*>/g, ' ').replace(/&(?:nbsp|amp|#160);|[&+/_–—-]/gi, ' ').replace(/\s+/g, ' ');
  return retired.some(pattern => pattern.test(plain));
}
