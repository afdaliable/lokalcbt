const RELEASE_API = "https://api.github.com/repos/afdaliable/lokalcbt/releases/latest";
const CACHE_MS = 6 * 60 * 60 * 1000;

type Update = { version: string; url: string };

export class UpdateCheck {
  private expires = 0;
  private result: Promise<Update | null> = Promise.resolve(null);

  constructor(
    private readonly version: string,
    private readonly fetcher: (url: string, init: RequestInit) => Promise<Response> = fetch,
    private readonly now = Date.now,
  ) {}

  check(enabled: boolean): Promise<Update | null> {
    if (!enabled) return Promise.resolve(null);
    if (this.now() >= this.expires) {
      this.expires = this.now() + CACHE_MS;
      this.result = this.fetchRelease().catch(() => null);
    }
    return this.result;
  }

  private async fetchRelease() {
    const response = await this.fetcher(RELEASE_API, {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(2500),
      redirect: "error",
    });
    if (!response.ok) return null;
    const release = await response.json();
    const tag = release.tag_name;
    if (typeof tag !== "string" || !/^v\d+\.\d+\.\d+$/.test(tag)) return null;
    const version = tag.slice(1);
    if (!Bun.semver.satisfies(version, `>${this.version}`)) return null;
    return { version, url: `https://github.com/afdaliable/lokalcbt/releases/tag/${tag}` };
  }
}
