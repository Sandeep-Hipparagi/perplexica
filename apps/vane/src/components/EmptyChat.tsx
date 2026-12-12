'use client';

import { useEffect, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import EmptyChatMessageInput from './EmptyChatMessageInput';
import WeatherWidget from './WeatherWidget';
import NewsArticleWidget from './NewsArticleWidget';
import SettingsButtonMobile from '@/components/Settings/SettingsButtonMobile';
import BridgeStatusPill from './Harness2/BridgeStatusPill';
import { useChat } from '@/lib/hooks/useChat';
import {
  getShowNewsWidget,
  getShowWeatherWidget,
} from '@/lib/config/clientRegistry';

const QUICK_PROMPTS = [
  'Compare recursive agent loops vs standard RAG',
  'Summarize recent local AI inference benchmarks',
  'Search academic papers on tool-augmented LLMs',
];

const EmptyChat = () => {
  const { sendMessage } = useChat();
  const [showWeather, setShowWeather] = useState(() =>
    typeof window !== 'undefined' ? getShowWeatherWidget() : true,
  );
  const [showNews, setShowNews] = useState(() =>
    typeof window !== 'undefined' ? getShowNewsWidget() : true,
  );

  useEffect(() => {
    const updateWidgetVisibility = () => {
      setShowWeather(getShowWeatherWidget());
      setShowNews(getShowNewsWidget());
    };

    updateWidgetVisibility();

    window.addEventListener('client-config-changed', updateWidgetVisibility);
    window.addEventListener('storage', updateWidgetVisibility);

    return () => {
      window.removeEventListener(
        'client-config-changed',
        updateWidgetVisibility,
      );
      window.removeEventListener('storage', updateWidgetVisibility);
    };
  }, []);

  return (
    <div className="relative vane-ambient-surface min-h-screen">
      <div className="absolute right-5 top-5 z-10 flex flex-row items-center justify-end">
        <SettingsButtonMobile />
      </div>
      <div className="flex flex-col items-center justify-center min-h-screen max-w-screen-sm mx-auto p-2 space-y-5">
        <div className="vane-enter relative z-20 flex flex-col items-center justify-center w-full space-y-6">
          <BridgeStatusPill />
          <h1 className="text-black/80 dark:text-white/80 text-3xl font-medium tracking-tight text-center">
            Research begins here.
          </h1>
          <EmptyChatMessageInput />
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {QUICK_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => sendMessage(prompt)}
                className="vane-card-lift inline-flex items-center gap-1 rounded-full border border-light-200 dark:border-dark-200 bg-light-secondary/80 dark:bg-dark-secondary/80 px-3 py-1.5 text-xs text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white hover:border-[#24A0ED]/40 min-h-[28px]"
              >
                <span>{prompt}</span>
                <ArrowUpRight
                  size={12}
                  className="text-[#24A0ED] opacity-80"
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>
        </div>
        {(showWeather || showNews) && (
          <div className="vane-enter relative z-10 flex flex-col w-full gap-4 mt-2 sm:flex-row sm:justify-center">
            {showWeather && (
              <div className="flex-1 w-full vane-card-lift rounded-2xl">
                <WeatherWidget />
              </div>
            )}
            {showNews && (
              <div className="flex-1 w-full vane-card-lift rounded-2xl">
                <NewsArticleWidget />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default EmptyChat;
