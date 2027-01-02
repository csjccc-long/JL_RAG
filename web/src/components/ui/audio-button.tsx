import { cn } from '@/lib/utils';
import { Mic } from 'lucide-react';
import {
  CSSProperties,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Button } from './button';
import GlyphMoundVoiceInput from './glyph-mound-voice-input';

export const AudioButton = ({
  onOk,
  testId,
}: {
  onOk?: (transcript: string) => void;
  testId?: string;
}) => {
  const [open, setOpen] = useState(false);
  const [panelPos, setPanelPos] = useState<{
    left: number;
    bottom: number;
  } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const updatePos = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const panelW = Math.min(420, window.innerWidth - 24);
    const rawLeft = rect.right - panelW;
    const clampedLeft = Math.max(
      12,
      Math.min(rawLeft, window.innerWidth - panelW - 12),
    );
    const bottom = Math.max(12, window.innerHeight - rect.top + 12);
    setPanelPos({ left: clampedLeft, bottom });
  }, []);

  useEffect(() => {
    if (!open) return;
    updatePos();
    const onResizeOrScroll = () => updatePos();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        panelRef.current &&
        !panelRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [open, updatePos]);

  const panelStyle: CSSProperties = panelPos
    ? {
        position: 'fixed',
        left: panelPos.left,
        bottom: panelPos.bottom,
        zIndex: 9999,
      }
    : { position: 'fixed', left: -9999, bottom: -9999, zIndex: 9999 };

  return (
    <div className="relative flex items-center justify-center">
      <Button
        ref={triggerRef}
        type="button"
        variant="ghost"
        size="icon"
        data-testid={testId}
        aria-label="语音输入"
        aria-expanded={open}
        onClick={() => {
          updatePos();
          setOpen((prev) => !prev);
        }}
        className={cn(
          'size-8 rounded-full transition-colors',
          open && 'bg-accent-primary/15 text-accent-primary',
        )}
      >
        <Mic className="size-4" />
      </Button>

      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={panelRef}
              style={panelStyle}
              className="animate-in fade-in zoom-in-95 slide-in-from-bottom-2 duration-200"
            >
              <GlyphMoundVoiceInput
                variant="glyph"
                autoStart
                onTranscript={(text) => {
                  onOk?.(text);
                }}
                onClose={() => setOpen(false)}
              />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
};
