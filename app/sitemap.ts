import type { MetadataRoute } from "next";
import { CANONIEK_DOMEIN } from "@/lib/domein";
import { getPublishedBlogPosts } from "@/lib/marketing/blog-posts";
import { juridischePublicatie, juridischeSitemapRegels } from "@/lib/juridisch/documenten";

// Ontbrak volledig (404 op productie, gemeten). Alleen de publieke marketingpagina's -- de
// ingelogde app hoort sowieso niet in een sitemap, en staat nu ook achter O1_AUTH_ENFORCED.
export default function sitemap(): MetadataRoute.Sitemap {
  const basis = `https://${CANONIEK_DOMEIN}`;
  const statisch: MetadataRoute.Sitemap = [
    { url: basis, changeFrequency: "monthly", priority: 1 },
    { url: `${basis}/how-it-works`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${basis}/demo`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${basis}/pricing`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${basis}/vs`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${basis}/faq`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${basis}/blog`, changeFrequency: "weekly", priority: 0.7 },
  ];
  // getPublishedBlogPosts(), niet de ruwe BLOG_POSTS: er stonden hier ook de twee drafts
  // (published: false, zie lib/marketing/blog-posts.ts) in -- generateStaticParams filtert ze al
  // wel uit, dus /blog/dashboard-illusie-pro-con en /blog/god-view-collectieve-marktdata gaven
  // een 404, terwijl de sitemap ze wél aan Google en AI-crawlers aanbood. Twee dode links in je
  // eigen sitemap is precies het soort signaal dat crawlbudget verspilt en een site minder
  // betrouwbaar laat lijken. Gevonden bij de blog SEO/GEO-audit, 22 augustus 2026.
  const artikelen: MetadataRoute.Sitemap = getPublishedBlogPosts().map((post) => ({
    url: `${basis}/blog/${post.slug}`,
    lastModified: post.datum,
    changeFrequency: "yearly",
    priority: 0.5,
  }));
  // /privacy en /voorwaarden alleen als ze publiceerbaar zijn (anders zijn ze een 404).
  return [...statisch, ...juridischeSitemapRegels(juridischePublicatie(), basis), ...artikelen];
}
