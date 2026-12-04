import type { Project } from "./types.ts";

// The web page of a git repository fetched over http(s): the URL without
// ".git", which GitHub, GitLab, Gitea and Forgejo all serve. An ssh URL is
// not guessed at: its host need not be the one of the web pages.
export function repositoryPage(url: string): string | null {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return null;
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.username || parsed.password) return null;
    const path = parsed.pathname.replace(/\/+$/, "").replace(/\.git$/, "");
    if (!path || path === "/") return null;
    return `${parsed.origin}${path}`;
}

// The server of a git project has another commit where its reference
// stands than the one fetched: a sync would bring it.
export function updateAvailable(project: Project): boolean {
    return project.kind === "git" && !!project.revision && !!project.remote.revision
        && project.remote.revision !== project.revision;
}

// A reference that names a commit never moves: nothing to ask its server.
export function checksForUpdates(project: Project): boolean {
    return project.kind === "git" && !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(project.ref);
}
