import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  X,
  Play,
  DownloadSimple,
  ArrowUpRight,
  SignOut,
  Check,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import type { StudioRender, StudioVoice } from '@/data/studioVoices';

interface StudioLibraryDrawerProps {
  open: boolean;
  onClose: () => void;
  voices: StudioVoice[];
  selectedVoiceId: string;
  onSelectVoice: (id: string) => void;
  onStartNewClone: () => void;
  renders: StudioRender[];
  activeRenderId: string;
  onPlayRender: (id: string) => void;
  roleLabel: string;
  charsUsed: number;
  charsLimit: number;
  onUpgradeClick: () => void;
}

export const StudioLibraryDrawer: React.FC<StudioLibraryDrawerProps> = ({
  open,
  onClose,
  voices,
  selectedVoiceId,
  onSelectVoice,
  onStartNewClone,
  renders,
  activeRenderId,
  onPlayRender,
  roleLabel,
  charsUsed,
  charsLimit,
  onUpgradeClick,
}) => {
  const [tab, setTab] = useState<'voices' | 'renders'>('voices');

  if (!open) return null;

  const usagePct = Math.min(100, Math.round((charsUsed / charsLimit) * 100));

  return (
    <div className="fixed inset-0 z-50 flex justify-end font-display">
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Close library drawer"
        onClick={onClose}
        className="flex-1 bg-black/20 backdrop-blur-[2px]"
      />

      {/* Spacious Slide-Over Panel (Zero visible scrollbar) */}
      <aside className="w-full max-w-[440px] h-full bg-white border-l border-line shadow-studio-lg flex flex-col justify-between">
        {/* Top Bar */}
        <div className="px-8 h-20 shrink-0 border-b border-line flex items-center justify-between">
          <div className="inline-flex items-center gap-1 p-1 rounded-full bg-canvas-recessed">
            <button
              type="button"
              onClick={() => setTab('voices')}
              className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                tab === 'voices'
                  ? 'bg-white text-ink shadow-xs'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              My Voices ({voices.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('renders')}
              className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                tab === 'renders'
                  ? 'bg-white text-ink shadow-xs'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              Renders ({renders.length})
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close library"
            className="w-9 h-9 rounded-full flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-canvas-recessed transition-colors"
          >
            <X weight="bold" className="w-4 h-4" />
          </button>
        </div>

        {/* Airy Scrollable Drawer Body (Hidden Scrollbar) */}
        <div className="flex-1 overflow-y-auto no-scrollbar px-8 py-7">
          {tab === 'voices' ? (
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-muted">
                  Available Voices
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onStartNewClone();
                    onClose();
                  }}
                  className="text-xs font-semibold text-ink hover:underline"
                >
                  + New clone
                </button>
              </div>

              <div className="divide-y divide-line border-y border-line">
                {voices.map((voice) => {
                  const selected = voice.id === selectedVoiceId;
                  return (
                    <button
                      key={voice.id}
                      type="button"
                      onClick={() => {
                        onSelectVoice(voice.id);
                        onClose();
                      }}
                      className="w-full py-5 flex items-center justify-between gap-4 text-left hover:opacity-75 transition-opacity"
                    >
                      <div className="space-y-1">
                        <div className="text-[15px] font-semibold text-ink flex items-center gap-2">
                          <span>{voice.name}</span>
                          {voice.isCustom && (
                            <span className="font-mono text-[10px] text-ink-muted">
                              CLONED
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-ink-secondary">
                          {voice.accent} · {voice.style}
                        </div>
                      </div>
                      {selected && (
                        <span className="w-7 h-7 rounded-full bg-ink text-white flex items-center justify-center shrink-0">
                          <Check weight="bold" className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              <span className="block font-mono text-[11px] uppercase tracking-[0.14em] text-ink-muted">
                Recent Watermarked Masters
              </span>

              <div className="divide-y divide-line border-y border-line">
                {renders.map((item) => {
                  const active = item.id === activeRenderId;
                  return (
                    <div
                      key={item.id}
                      className="py-5 flex items-center justify-between gap-4"
                    >
                      <button
                        type="button"
                        onClick={() => onPlayRender(item.id)}
                        className="flex items-center gap-4 min-w-0 text-left flex-1"
                      >
                        <span
                          className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 border transition-colors ${
                            active
                              ? 'bg-ink text-white border-ink'
                              : 'bg-white text-ink border-line-strong'
                          }`}
                        >
                          <Play weight="fill" className="w-3.5 h-3.5 ml-0.5" />
                        </span>
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-[15px] font-semibold text-ink truncate">
                            {item.title}
                          </div>
                          <div className="text-xs text-ink-secondary truncate">
                            {item.voiceName} · {item.format} · {item.createdAt}
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          toast.success('Export ready', {
                            description: `Downloading ${item.title} (${item.format}).`,
                          })
                        }
                        aria-label={`Download ${item.title}`}
                        className="p-2.5 rounded-full text-ink-secondary hover:text-ink hover:bg-canvas-recessed transition-colors"
                      >
                        <DownloadSimple weight="bold" className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Bottom Plan & Account Footer */}
        <div className="px-8 py-6 border-t border-line space-y-4 bg-white">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-ink">Starter · ₦0</span>
              <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                {charsUsed.toLocaleString()} / {charsLimit.toLocaleString()} chars
              </span>
            </div>
            <div className="h-[2px] w-full bg-line rounded-full overflow-hidden">
              <div
                className="h-full bg-ink transition-all duration-300"
                style={{ width: `${usagePct}%` }}
              />
            </div>
            <button
              type="button"
              onClick={onUpgradeClick}
              className="w-full inline-flex items-center justify-between text-xs font-semibold text-ink hover:opacity-75 transition-opacity pt-1"
            >
              <span>Upgrade to Creator · ₦15,000/mo</span>
              <ArrowUpRight weight="bold" className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="pt-4 border-t border-line flex items-center justify-between text-xs">
            <span className="text-ink-secondary">{roleLabel} Workspace</span>
            <Link
              to="/signin"
              className="inline-flex items-center gap-1.5 font-medium text-ink-secondary hover:text-ink transition-colors"
            >
              <SignOut weight="bold" className="w-3.5 h-3.5" />
              <span>Sign out</span>
            </Link>
          </div>
        </div>
      </aside>
    </div>
  );
};
