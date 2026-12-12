import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Newspaper } from 'lucide-react';

interface Article {
  title: string;
  content: string;
  url: string;
  thumbnail: string;
}

const getSafeThumbnailUrl = (rawUrl: string): string | null => {
  try {
    const parsed = new URL(rawUrl);
    const idParam = parsed.searchParams.get('id');
    return idParam
      ? `${parsed.origin}${parsed.pathname}?id=${encodeURIComponent(idParam)}`
      : parsed.toString();
  } catch {
    return null;
  }
};

const NewsArticleWidget = () => {
  const [article, setArticle] = useState<Article | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    fetch('/api/discover?mode=preview')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        const articles = (data.blogs || []).filter((a: Article) => a.thumbnail);
        setArticle(
          articles.length > 0
            ? articles[Math.floor(Math.random() * articles.length)]
            : null,
        );
        setLoading(false);
      })
      .catch(() => {
        setError(true);
        setLoading(false);
      });
  }, []);

  return (
    <div className="bg-light-secondary dark:bg-dark-secondary rounded-2xl border border-light-200 dark:border-dark-200 shadow-sm shadow-light-200/10 dark:shadow-black/25 flex flex-row items-stretch w-full h-24 min-h-[96px] max-h-[96px] p-0 overflow-hidden">
      {loading ? (
        <div className="animate-pulse flex flex-row items-stretch w-full h-full">
          <div className="w-24 min-w-24 max-w-24 h-full bg-light-200 dark:bg-dark-200" />
          <div className="flex flex-col justify-center flex-1 px-3 py-2 gap-2">
            <div className="h-4 w-3/4 rounded bg-light-200 dark:bg-dark-200" />
            <div className="h-3 w-1/2 rounded bg-light-200 dark:bg-dark-200" />
          </div>
        </div>
      ) : error ? (
        <div className="flex items-center px-4 w-full text-xs text-red-400">
          Could not load news.
        </div>
      ) : article ? (
        <a
          href={`/?q=Summary: ${article.url}`}
          className="flex flex-row items-stretch w-full h-full relative overflow-hidden group"
        >
          <div className="relative w-24 min-w-24 max-w-24 h-full overflow-hidden">
            {(() => {
              const safeThumb = getSafeThumbnailUrl(article.thumbnail);
              return safeThumb ? (
                <img
                  className="object-cover w-full h-full bg-light-200 dark:bg-dark-200 group-hover:scale-110 transition-transform duration-300"
                  src={safeThumb}
                  alt={article.title}
                />
              ) : (
                <div className="w-full h-full bg-light-200 dark:bg-dark-200 flex items-center justify-center">
                  <Newspaper
                    size={20}
                    className="text-black/40 dark:text-white/40"
                    aria-hidden="true"
                  />
                </div>
              );
            })()}
          </div>
          <div className="flex flex-col justify-center flex-1 px-3 py-2">
            <div className="font-semibold text-xs text-black dark:text-white leading-tight line-clamp-2 mb-1">
              {article.title}
            </div>
            <p className="text-black/60 dark:text-white/60 text-[10px] leading-relaxed line-clamp-2">
              {article.content}
            </p>
          </div>
        </a>
      ) : (
        <Link
          href="/discover"
          className="flex flex-row items-center gap-3 px-4 py-3 w-full h-full hover:bg-light-200/40 dark:hover:bg-dark-200/40 transition-colors"
        >
          <div className="h-10 w-10 rounded-xl bg-light-200 dark:bg-dark-200 flex items-center justify-center shrink-0">
            <Newspaper
              size={18}
              className="text-[#24A0ED]"
              aria-hidden="true"
            />
          </div>
          <div className="flex flex-col min-w-0">
            <span className="text-xs font-semibold text-black dark:text-white">
              Discover Headlines
            </span>
            <span className="text-[11px] text-black/55 dark:text-white/55 truncate">
              Configure SearXNG in Settings to stream news
            </span>
          </div>
        </Link>
      )}
    </div>
  );
};

export default NewsArticleWidget;
