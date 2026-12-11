import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { api } from "../api";
import { ErrorNote } from "../components/Layout";
import { VersionList } from "../components/VersionList";
import { Viewer } from "../components/Viewer";

/** Read-only view through a public link; works without signing in. */
export function PublicPage() {
  const slug = useParams().slug!;
  const view = useQuery({ queryKey: ["public", slug], queryFn: () => api.publicView(slug) });
  const [selected, setSelected] = useState<number | null>(null);
  if (view.error) return <ErrorNote error={view.error} />;
  if (!view.data) return <div className="h-96 animate-pulse rounded-lg bg-panel" />;
  const { artifact, versions } = view.data;
  const shown = selected ?? artifact.currentVersion;
  const version = versions.find((v) => v.number === shown) ?? versions[0];
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <section className="min-w-0 space-y-3">
        <div>
          <h1 className="truncate font-serif text-2xl">{artifact.title}</h1>
          <p className="text-sm text-muted">
            <span className="badge mr-2">{version.format}</span>
            {version.filename} · version {shown} of {artifact.versionCount} · shared by {artifact.ownerEmail}
          </p>
        </div>
        <Viewer
          queryKey={["public-content", slug, version.id]}
          load={() => api.publicContentUrl(slug, shown)}
          format={version.format}
          title={`${artifact.title}, version ${shown}`}
        />
      </section>
      <aside>
        <VersionList
          versions={versions}
          current={artifact.currentVersion}
          selected={shown}
          onSelect={setSelected}
          onDownload={async (n) => location.assign((await api.publicContentUrl(slug, n, true)).url)}
        />
      </aside>
    </div>
  );
}
