// Which web pages may use the API. A browser lets any site a person visits send requests to this machine, and with
// sign-in off the API acts as the owner, so only TeamBot's own pages are answered.
import net from 'node:net';

function hostname(host: string): string {
  try {
    return new URL(`http://${host}`).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** The page that sent a request (its Origin header) is TeamBot itself: at the address it was opened at, or the public one. */
export function sameSite(origin: string, host: string | undefined, publicUrl: string): boolean {
  try {
    const page = new URL(origin);
    return page.host === host || (!!publicUrl && page.origin === new URL(publicUrl).origin);
  } catch {
    return false; // "null": a sandboxed frame, or a page that hides where it is
  }
}

/**
 * Whether a Host header names this server. Someone else's site can point its own name at this machine (DNS rebinding);
 * its pages then look like TeamBot's own, except that the name is theirs. Such a name is always a full domain, so IP
 * addresses, localhost and names without a dot (this computer on the local network) are fine.
 */
export function knownHost(host: string | undefined, publicUrl: string): boolean {
  if (!host) return true; // not a browser
  const name = hostname(host);
  if (!name) return false;
  if (net.isIP(name.replace(/^\[|\]$/g, '')) || !name.includes('.') || name.endsWith('.localhost')) return true;
  return !!publicUrl && name === hostname(publicUrl.replace(/^[a-z]+:\/\//i, ''));
}
