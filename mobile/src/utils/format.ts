/** 225 → "3:45" */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '0:00';
  }
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export function formatDuration(ms: number | null | undefined): string {
  return ms ? formatTime(ms / 1000) : '';
}

/** 13234516 → "3 h 40 min" */
export function formatTotal(ms: number): string {
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  if (bytes < 1024 ** 3) {
    return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
  }
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

export function greeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) {
    return 'Bom dia';
  }
  if (hour >= 12 && hour < 18) {
    return 'Boa tarde';
  }
  return 'Boa noite';
}

export function capitalize(text: string): string {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** timestamp (segundos) → "agora", "há 5 min", "há 3 h", "ontem", "há 4 dias", "12/10" */
export function formatAgo(timestamp: number | null | undefined): string {
  if (!timestamp) {
    return 'nunca';
  }
  const seconds = Date.now() / 1000 - timestamp;
  if (seconds < 90) {
    return 'agora';
  }
  if (seconds < 3600) {
    return `há ${Math.round(seconds / 60)} min`;
  }
  if (seconds < 86400) {
    return `há ${Math.round(seconds / 3600)} h`;
  }
  const days = Math.floor(seconds / 86400);
  if (days === 1) {
    return 'ontem';
  }
  if (days < 30) {
    return `há ${days} dias`;
  }
  const date = new Date(timestamp * 1000);
  return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}`;
}
