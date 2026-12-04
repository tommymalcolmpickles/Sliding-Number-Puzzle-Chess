// Stands in for '@devvit/web/client' in the dev builds (dev/build.mjs aliases it), so the dev
// pages run in a plain browser. The dev pages pass their own mock Platform to the screens;
// these exist only so api.ts links.
type Msg = unknown;
export const context = { postId: 't3_dev', userId: undefined, username: undefined, postData: undefined, subredditName: 'dev' };
export function getWebViewMode(): 'inline' | 'expanded' { return 'inline'; }
export function requestExpandedMode(_event: MouseEvent, entry: string): void { console.info('[dev] requestExpandedMode', entry); }
export async function showShareSheet(opts: { title?: string; text?: string; data?: string }): Promise<void> { console.info('[dev] share', opts); }
export function getShareData(): string | undefined { return undefined; }
export function navigateTo(url: string): void { console.info('[dev] navigateTo', url); }
export function showToast(text: string): void { console.info('[dev] toast', text); }
export function showLoginPrompt(): void { console.info('[dev] login prompt'); }
export function connectRealtime(opts: { channel: string; onMessage(m: Msg): void; onConnect?(c: string): void }): { disconnect(): Promise<void> } {
  setTimeout(() => opts.onConnect?.(opts.channel), 50);
  return { async disconnect() { /* nothing */ } };
}
