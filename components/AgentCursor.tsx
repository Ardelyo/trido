import React, { useEffect, useState, useRef } from 'react';
import { useStore } from '../store';
import { ChevronDown } from 'lucide-react';
import { useTranslation } from '../utils/translations';
import gsap from 'gsap';

export const AgentCursor: React.FC = () => {
  const { t } = useTranslation();
  const { cursorPosition, isThinking, isActing, isClicking, currentAction, viewportTransform, agentMessage } = useStore();
  const [displayMessage, setDisplayMessage] = useState<string | null>(null);
  const [thinkTime, setThinkTime] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const badgeRef = useRef<HTMLDivElement>(null);

  const zoom = viewportTransform[0];
  const panX = viewportTransform[4];
  const panY = viewportTransform[5];

  const screenX = cursorPosition.x * zoom + panX;
  const screenY = cursorPosition.y * zoom + panY;

  // GSAP Smooth Coordinate Tracking
  useEffect(() => {
    if (!containerRef.current) return;
    gsap.to(containerRef.current, {
      x: screenX,
      y: screenY,
      duration: 0.35,
      ease: 'power2.out',
    });
  }, [screenX, screenY]);

  // GSAP Pulse on Agent Badge during processing
  useEffect(() => {
    if (isThinking && badgeRef.current) {
      const pulse = gsap.to(badgeRef.current, {
        scale: 1.05,
        duration: 0.6,
        repeat: -1,
        yoyo: true,
        ease: 'sine.inOut',
      });
      return () => {
        pulse.kill();
      };
    }
  }, [isThinking]);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;
    if (isThinking) {
      setThinkTime(0);
      interval = setInterval(() => {
        setThinkTime((t) => t + 1);
      }, 1000);
    } else {
      setThinkTime(0);
    }
    return () => clearInterval(interval);
  }, [isThinking]);

  // Speech bubble display timer
  useEffect(() => {
    if (agentMessage) {
      setDisplayMessage(agentMessage);
      const timer = setTimeout(() => {
        useStore.getState().setAgentMessage(null);
      }, Math.min(12000, 5000 + agentMessage.length * 40));
      return () => clearTimeout(timer);
    } else {
      setDisplayMessage(null);
    }
  }, [agentMessage]);

  const isVisible = isThinking || isActing || !!displayMessage;
  
  return (
    <div
      ref={containerRef}
      className={`pointer-events-none fixed top-0 left-0 z-[100] flex flex-col items-start transition-opacity duration-300 will-change-transform ${isVisible ? 'opacity-100' : 'opacity-0'}`}
      style={{
        transform: `translate3d(${screenX}px, ${screenY}px, 0)`,
      }}
    >
      {/* SPEECH BUBBLE */}
      {displayMessage && (
        <div className="absolute bottom-8 left-4 z-50 animate-in slide-in-from-bottom-2 fade-in duration-300 pointer-events-auto">
          <details className="relative rounded-surface rounded-bl-none bg-white shadow-float border border-ink/10 overflow-hidden group min-w-[200px] max-w-[320px]">
            <summary className="p-3 text-sm font-semibold text-trido cursor-pointer hover:bg-paper list-none flex items-center gap-2 select-none [&::-webkit-details-marker]:hidden relative">
              <span className="relative flex h-2 w-2 mr-1">
                <span className="relative inline-flex rounded-full h-2 w-2 bg-trido"></span>
              </span>
              Jawaban Trido
              <ChevronDown size={16} className="ml-auto group-open:rotate-180 transition-transform" />
            </summary>
            <div className="px-3 pb-3 pt-2 text-sm text-ink border-t border-ink/10 max-h-[300px] overflow-y-auto whitespace-pre-wrap">
              {displayMessage}
            </div>
            {/* Tail */}
            <div className="absolute -bottom-2 left-0 h-4 w-4 bg-white hidden group-open:block" style={{ clipPath: 'polygon(0 0, 100% 0, 0 100%)' }}></div>
          </details>
        </div>
      )}

      {/* The Cursor Tip (Figma style) */}
      <div className={`relative transition-transform duration-100 ${isClicking ? 'scale-75' : 'scale-100'}`}>
        <svg 
          width="24" 
          height="24" 
          viewBox="0 0 24 24" 
          fill="none" 
          className="drop-shadow-md"
        >
          <path 
            d="M3 3L10.5 20.5L13.5 13.5L20.5 10.5L3 3Z" 
            fill={isClicking ? "#ef4444" : "#1550aa"} 
            stroke="white" 
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
        
        {/* Click Ripple Effect */}
        {isClicking && (
          <div className="absolute -left-2 -top-2 h-10 w-10 animate-ping rounded-full border-2 border-trido opacity-75"></div>
        )}
      </div>

      {/* Label / Status Bubble */}
      <div 
        ref={badgeRef}
        className={`
          absolute left-5 top-5 flex items-center gap-2 whitespace-nowrap rounded-br-xl rounded-bl-xl rounded-tr-xl 
          bg-ink px-3 py-1.5 text-sm font-semibold text-white shadow-float
          transition-all duration-300 origin-top-left
          ${(isThinking || currentAction) ? 'opacity-100 scale-100' : 'opacity-0 scale-75'}
        `}
      >
        {isThinking && (
          <div className="flex flex-col items-start gap-0.5">
            <div className="flex items-center gap-2">
              <div className="h-2 w-2 animate-bounce rounded-full bg-white" />
              <span>{currentAction || t('thinking', 'Berpikir...')}</span>
            </div>
            {thinkTime >= 5 && <span className="text-xs font-medium text-white/70 tabular-nums">{thinkTime} detik</span>}
          </div>
        )}
        {!isThinking && currentAction && (
          <span>{currentAction}</span>
        )}
      </div>
    </div>
  );
};
