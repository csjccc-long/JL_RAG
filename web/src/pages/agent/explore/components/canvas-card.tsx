import { Card, CardContent } from '@/components/ui/card';
import { IFlow } from '@/interfaces/database/agent';
import { cn } from '@/lib/utils';
import { ChatMascotAvatar } from '@/pages/next-chats/chat/components/chat-mascot-avatar';

interface CanvasCardProps {
  canvas: IFlow;
  selected?: boolean;
  onClick: () => void;
}

export function CanvasCard({ canvas, selected, onClick }: CanvasCardProps) {
  return (
    <Card
      onClick={onClick}
      className={cn(
        'cursor-pointer hover:shadow-md transition-shadow',
        selected && 'bg-bg-card',
      )}
    >
      <CardContent className="p-3 flex gap-2 items-start">
        <ChatMascotAvatar
          variant="fluffy"
          seed={canvas.id || canvas.title}
          size={36}
          animateEyes={false}
          className="flex-shrink-0"
        />
        <div className="flex-1 min-w-0">
          <div className="text-base font-bold truncate">{canvas.title}</div>
          {canvas.description && (
            <div className="text-sm text-text-secondary truncate">
              {canvas.description}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
