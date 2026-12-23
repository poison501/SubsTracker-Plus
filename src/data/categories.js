import { getKVJson, putKVJson } from './kv.js';
import { categoryTokens } from '../core/categories.js';

const KEY = 'categories';

/**
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @returns {Promise<string[]>}
 */
export async function getCategories(env) {
  return categoryTokens(await getKVJson(env, KEY));
}

/**
 * @param {{ SUBSCRIPTIONS_KV: KVNamespace }} env
 * @param {string} category
 */
export async function addCategory(env, category) {
  const tags = categoryTokens(category);
  if (!tags.length) return;
  const list = await getCategories(env);
  const merged = new Set([...list, ...tags]);
  if (merged.size !== list.length) await putKVJson(env, KEY, [...merged].sort());
}
