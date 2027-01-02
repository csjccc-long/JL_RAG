import { Authorization } from '@/constants/authorization';
import { cn } from '@/lib/utils';
import api from '@/utils/api';
import { getAuthorization } from '@/utils/authorization-util';
import { Mic, Square } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { Button } from './button';
import { convertBlobToWav16k } from './glyph-mound-voice-input';
import message from './message';

export const AudioButton = ({
  onOk,
  testId,
}: {
  onOk?: (transcript: string) => void;
  testId?: string;
}) => {
  const [recording, setRecording] = useState(false);
  const [processing, setProcessing] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const toggle = useCallback(async () => {
    if (processing) return;
    if (recording) {
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      message.error('当前浏览器不支持麦克风录音');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const rec = new MediaRecorder(stream);
      recorderRef.current = rec;
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = async () => {
        stopStream();
        const blob = new Blob(chunksRef.current, {
          type: rec.mimeType || 'audio/webm',
        });
        if (!blob.size) return;
        setProcessing(true);
        try {
          const wav = await convertBlobToWav16k(blob).catch(() => blob);
          const file = new File(
            [wav],
            wav.type === 'audio/wav' ? 'recording.wav' : 'recording.webm',
            { type: wav.type || 'audio/wav' },
          );
          const formData = new FormData();
          formData.append('file', file);
          formData.append('stream', 'false');
          const resp = await fetch(api.chatsTranscriptions, {
            method: 'POST',
            headers: { [Authorization]: getAuthorization() },
            body: formData,
          });
          const { data, code, message: errMsg } = await resp.json();
          if (code === 0 && data?.text) {
            const text = String(data.text);
            if (text.startsWith('**ERROR**')) {
              message.error(text.replace(/^\*\*ERROR\*\*:\s*/, ''));
            } else {
              onOk?.(text);
            }
          } else if (errMsg) {
            message.error(errMsg);
          }
        } finally {
          setProcessing(false);
        }
      };
      rec.start();
      setRecording(true);
    } catch {
      stopStream();
      message.error('无法访问麦克风，请检查浏览器权限');
    }
  }, [onOk, processing, recording]);

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      data-testid={testId}
      onClick={() => void toggle()}
      className={cn(
        'size-8 rounded-full',
        recording && 'bg-accent-primary/15 text-accent-primary',
      )}
    >
      {recording ? <Square className="size-3.5" /> : <Mic className="size-4" />}
    </Button>
  );
};
