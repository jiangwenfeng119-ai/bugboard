"use client";

import { useState } from "react";
import Link from "next/link";
import { IconSearch } from "@/components/Icons";
import { SectionTitle } from "@/components/SectionTitle";
import type { ProductSearchHit } from "@/lib/product-center";

const KIND_LABEL: Record<ProductSearchHit["kind"], string> = {
  knowledge: "知识条目",
  decision: "产品决定",
  handbook: "手写正文",
  bug: "报障",
  document: "文档",
};

export function ProductSearch({ projectId }: { projectId: number }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<ProductSearchHit[] | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function search() {
    const q = query.trim();
    if (!q) {
      setHits(null);
      setError("");
      return;
    }
    setPending(true);
    setError("");
    setHits(null);
    try {
      const res = await fetch(
        `/api/projects/${projectId}/product-search?q=${encodeURIComponent(q)}`
      );
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        hits?: ProductSearchHit[];
      };
      if (!res.ok) {
        setError(data.error || "搜索失败");
        setHits(null);
        return;
      }
      setHits(data.hits || []);
    } catch {
      setError("网络异常，请重试");
      setHits(null);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="bb-card bb-section-card bb-product-search">
      <SectionTitle icon={<IconSearch size={16} />}>搜这个产品</SectionTitle>
      <form
        className="bb-knowledge-toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          void search();
        }}
      >
        <input
          className="bb-input"
          aria-label="搜索知识、决定、正文、报障和文档"
          placeholder="搜知识条目、产品决定、手写正文、报障或文档"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button type="submit" className="bb-btn" disabled={pending}>
          {pending ? "搜索中" : "搜索"}
        </button>
      </form>
      {error ? <p className="bb-error">{error}</p> : null}
      {hits && hits.length === 0 ? <p className="bb-muted">没有对上的内容。</p> : null}
      {hits && hits.length > 0 ? (
        <ul className="bb-product-search-hits">
          {hits.map((hit) => (
            <li key={`${hit.kind}-${hit.id}-${hit.href}-${hit.title}`}>
              <span className="bb-badge">{KIND_LABEL[hit.kind]}</span>{" "}
              {hit.href.startsWith("#") || hit.href.startsWith("/api/") ? (
                <a
                  className="bb-ask-link"
                  href={hit.href}
                  {...(hit.href.startsWith("/api/") ? { target: "_blank", rel: "noreferrer" } : {})}
                >
                  {hit.title}
                </a>
              ) : (
                <Link className="bb-ask-link" href={hit.href} prefetch={false}>
                  {hit.title}
                </Link>
              )}
              {hit.excerpt ? <p className="bb-muted">{hit.excerpt}</p> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
