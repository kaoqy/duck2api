import type { SettingGroup, SettingItem } from '@/lib/api';

export type DraftValue = string | number | boolean;

/** Preferences only: the API remains the sole source of fields and validation metadata. */
export const COMMON_KEYS = new Set([
  'queue.maxGlobal',
  'queue.timeoutMs',
  'chat.maxConcurrency',
  'image.maxConcurrency',
  'image.upstreamModel',
  'image.publicUrls',
  'image.retentionDays',
  'image.retentionMaxFiles',
  'timeouts.totalMs',
  'timeouts.totalImageMs',
  'upstream.defaultModel',
  'socks.enabled',
  'proxy.strategy',
  'captcha.solverUrl',
  'api.publicBaseUrl',
  'gallery.public',
  'gallery.showPrompt',
  'log.level',
]);

const TASKS = [
  { id: 'traffic', label: '请求与容量', desc: '控制并发、排队和等待时间，让服务在负载下保持稳定。', prefixes: ['queue', 'chat', 'timeouts', 'stream'] },
  { id: 'generation', label: '图片与画廊', desc: '选择生成模型，管理图片访问、留存与公开展示。', prefixes: ['image', 'gallery', 'misc'] },
  { id: 'connectivity', label: '上游与网络', desc: '连接 Duck.ai、代理出口和验证码服务。', prefixes: ['upstream', 'pool', 'breaker', 'retry', 'proxy', 'socks', 'croxy', 'captcha'] },
  { id: 'access', label: '访问与安全', desc: '管理对外地址、跨域策略和后台登录安全。', prefixes: ['api', 'admin'] },
  { id: 'operations', label: '日志与维护', desc: '调整日志、数据库和服务生命周期行为。', prefixes: ['log', 'metrics', 'db', 'shutdown', 'server'] },
];

export interface SettingsTask {
  id: string;
  label: string;
  desc: string;
  items: SettingItem[];
}

export function enumValuesOf(item: SettingItem): string[] {
  const values = item.enumValues?.length ? item.enumValues : item.values;
  return Array.isArray(values) ? values : [];
}

export function sameValue(a: DraftValue, b: DraftValue): boolean {
  return String(a) === String(b);
}

export function isCustomized(item: SettingItem): boolean {
  return !sameValue(item.value, item.default);
}

export function formatSettingValue(item: SettingItem, value: DraftValue): string {
  if (item.type === 'bool') return value === true || value === 'true' ? '开启' : '关闭';
  if (value === '') return '留空';
  return `${value}${item.unit ? ` ${item.unit}` : ''}`;
}

export function taskGroups(items: SettingItem[], metadata: SettingGroup[] = []): SettingsTask[] {
  const groups = new Map(TASKS.map((task) => [task.id, { id: task.id, label: task.label, desc: task.desc, items: [] as SettingItem[] }]));
  for (const item of items) {
    const prefix = item.key.split('.')[0];
    const task = TASKS.find((candidate) => candidate.prefixes.includes(prefix) || candidate.prefixes.includes(item.group ?? ''));
    if (task) {
      groups.get(task.id)?.items.push(item);
      continue;
    }
    // New backend groups are rendered without requiring a frontend release.
    const id = `extra-${item.group || prefix || 'other'}`;
    if (!groups.has(id)) {
      const meta = metadata.find((group) => group.id === item.group);
      groups.set(id, { id, label: meta?.label ?? item.group ?? '其他设置', desc: meta?.desc ?? '服务端提供的其他配置项。', items: [] });
    }
    groups.get(id)?.items.push(item);
  }
  const order = new Map(metadata.map((group, index) => [group.id, index]));
  const rank = (item: SettingItem) => order.get(item.group ?? item.key.split('.')[0]) ?? metadata.length;
  return [...groups.values()].filter((group) => group.items.length > 0)
    .map((group) => ({ ...group, items: [...group.items].sort((a, b) => rank(a) - rank(b)) }))
    .sort((a, b) => Math.min(...a.items.map(rank)) - Math.min(...b.items.map(rank)));
}

export function commonKeysFor(items: SettingItem[], groups: SettingsTask[]): Set<string> {
  // A server-provided common flag is authoritative, even when all values are false.
  const hasMetadata = items.some((item) => typeof item.common === 'boolean');
  const selected = new Set(items.filter((item) => hasMetadata ? item.common === true : item.advanced !== true && COMMON_KEYS.has(item.key)).map((item) => item.key));
  // On an unfamiliar future API, offer a small useful default instead of a blank page.
  if (!hasMetadata && selected.size === 0) {
    for (const group of groups) {
      for (const item of group.items.filter((entry) => !entry.danger && entry.advanced !== true).slice(0, 2)) selected.add(item.key);
    }
  }
  return selected;
}

export function validateSetting(item: SettingItem, value: DraftValue): string | null {
  if (item.type === 'int') {
    if (String(value).trim() === '') return '请输入整数';
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || !Number.isInteger(numeric)) return '请输入整数';
    if (item.min !== undefined && numeric < item.min) return `不能小于 ${item.min}`;
    if (item.max !== undefined && numeric > item.max) return `不能大于 ${item.max}`;
  }
  if (item.required && String(value).trim() === '') return '此项不能为空';
  const options = enumValuesOf(item);
  if (item.type === 'enum' && options.length > 0 && !options.includes(String(value))) return '请选择有效取值';
  return null;
}
