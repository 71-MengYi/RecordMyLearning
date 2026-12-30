function pad(value: number, length = 2): string {
  return String(value).padStart(length, "0");
}

/**
 * Minimal local-time formatter implementing the moment tokens the plugin's
 * pure date helpers use. Production code calls Obsidian's bundled moment.js.
 */
export function moment(input?: number | Date): { format(format: string): string } {
  const date = input === undefined ? new Date() : input instanceof Date ? input : new Date(input);
  return {
    format(format: string): string {
      return format
        .replace(/YYYY/g, String(date.getFullYear()))
        .replace(/MM/g, pad(date.getMonth() + 1))
        .replace(/DD/g, pad(date.getDate()))
        .replace(/HH/g, pad(date.getHours()))
        .replace(/mm/g, pad(date.getMinutes()))
        .replace(/ss/g, pad(date.getSeconds()));
    }
  };
}

export default moment;
