export type StageKey = 'hod' | 'admin' | 'modify' | 'ready' | 'rejected' | 'return' | 'restock' | 'alert';

export const STAGES: Record<StageKey, { dark: string; light: string; label: string }> = {
  hod:      { dark: '96,165,250',  light: '59,110,230', label: 'HOD' },
  admin:    { dark: '74,222,128',  light: '22,163,74',  label: 'ADMIN' },
  modify:   { dark: '251,191,36',  light: '217,119,6',  label: 'MODIFY' },
  ready:    { dark: '45,212,191',  light: '13,148,136', label: 'READY' },
  rejected: { dark: '248,113,113', light: '220,38,38',  label: 'REJECTED' },
  return:   { dark: '165,180,252', light: '99,102,241', label: 'RETURN' },
  restock:  { dark: '148,163,184', light: '71,85,105',  label: 'RESTOCK' },
  alert:    { dark: '230,242,106', light: '132,150,8',  label: 'NEW' },
};

export function toStageKey(stage?: string | null, type?: string | null): StageKey {
  if (stage && stage in STAGES) return stage as StageKey;
  return type === 'alert' ? 'alert' : 'return';
}
