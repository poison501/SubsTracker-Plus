// 兼容旧订阅中的斜杠、空白，以及候选库中曾整串保存的标签。
export const CATEGORY_SEPARATOR_REGEX = /[\/,，\s]+/;

export function categoryTokens(value) {
  const entries = Array.isArray(value) ? value : [value];
  const tags = new Set();
  for (const entry of entries) {
    if (typeof entry !== 'string') continue;
    for (const tag of entry.split(CATEGORY_SEPARATOR_REGEX)) {
      if (tag) tags.add(tag);
    }
  }
  return [...tags];
}
