export function articleHostname(url: string): string | undefined {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

export function localArticleFilename(url: string): string | undefined {
  const name = /^minicc-local:[0-9a-f]{64}\/([^/]+)$/.exec(url)?.[1];
  try {
    return name ? decodeURIComponent(name) : undefined;
  } catch {
    return undefined;
  }
}
