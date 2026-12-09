'use client';

import { useEffect, useRef, useState } from 'react';
import { Gamepad2, RotateCcw, Trophy, X } from 'lucide-react';

interface TransferMiniGameProps {
  isTransferring: boolean;
  onClose: () => void;
}

interface FallingPacket {
  x: number;
  y: number;
  speed: number;
  radius: number;
  isBonus: boolean;
}

const CANVAS_WIDTH = 360;
const CANVAS_HEIGHT = 200;
const PADDLE_WIDTH = 68;
const PADDLE_HEIGHT = 10;
const BEST_SCORE_KEY = 'localdrop_best_score';

export function TransferMiniGame({
  isTransferring,
  onClose,
}: TransferMiniGameProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [score, setScore] = useState(0);
  const [bestScore, setBestScore] = useState(0);
  const [isGameOver, setIsGameOver] = useState(false);
  const [gameRunId, setGameRunId] = useState(0);

  const bestScoreRef = useRef(0);

  useEffect(() => {
    const saved = Number.parseInt(
      window.localStorage.getItem(BEST_SCORE_KEY) ?? '0',
      10,
    );
    const validSaved = Number.isFinite(saved) ? saved : 0;
    bestScoreRef.current = validSaved;

    const timer = window.setTimeout(() => {
      setBestScore(validSaved);
    }, 0);

    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let paddleX = (CANVAS_WIDTH - PADDLE_WIDTH) / 2;
    let currentScore = 0;
    let missed = 0;
    let frameCount = 0;
    let isStopped = false;
    let rafId = 0;
    const packets: FallingPacket[] = [];
    const keys = { left: false, right: false };

    function spawnPacket(): void {
      const isBonus = Math.random() < 0.18;
      packets.push({
        x: 18 + Math.random() * (CANVAS_WIDTH - 36),
        y: -12,
        speed: 1.7 + Math.min(2.6, currentScore * 0.04) + Math.random() * 0.9,
        radius: isBonus ? 9 : 7,
        isBonus,
      });
    }

    function updateBest(nextScore: number): void {
      if (nextScore > bestScoreRef.current) {
        bestScoreRef.current = nextScore;
        setBestScore(nextScore);
        window.localStorage.setItem(BEST_SCORE_KEY, String(nextScore));
      }
    }

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'ArrowLeft' || event.key === 'a') keys.left = true;
      if (event.key === 'ArrowRight' || event.key === 'd') keys.right = true;
    }

    function handleKeyUp(event: KeyboardEvent): void {
      if (event.key === 'ArrowLeft' || event.key === 'a') keys.left = false;
      if (event.key === 'ArrowRight' || event.key === 'd') keys.right = false;
    }

    function movePaddleFromClientX(clientX: number): void {
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const relX = ((clientX - rect.left) / rect.width) * CANVAS_WIDTH;
      paddleX = Math.max(
        0,
        Math.min(CANVAS_WIDTH - PADDLE_WIDTH, relX - PADDLE_WIDTH / 2),
      );
    }

    function handlePointerMove(event: PointerEvent): void {
      movePaddleFromClientX(event.clientX);
    }

    function handleTouchMove(event: TouchEvent): void {
      const touch = event.touches[0];
      if (touch) {
        movePaddleFromClientX(touch.clientX);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    canvas.addEventListener('pointermove', handlePointerMove);
    canvas.addEventListener('touchmove', handleTouchMove, { passive: true });

    function tick(): void {
      if (isStopped || !ctx) return;

      frameCount += 1;
      if (keys.left) paddleX = Math.max(0, paddleX - 5.5);
      if (keys.right) {
        paddleX = Math.min(CANVAS_WIDTH - PADDLE_WIDTH, paddleX + 5.5);
      }

      if (frameCount % 42 === 0) {
        spawnPacket();
      }

      ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

      // Subtle background grid
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.lineWidth = 1;
      for (let gx = 40; gx < CANVAS_WIDTH; gx += 40) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, CANVAS_HEIGHT);
        ctx.stroke();
      }

      const paddleY = CANVAS_HEIGHT - 20;

      for (let i = packets.length - 1; i >= 0; i -= 1) {
        const pkt = packets[i];
        pkt.y += pkt.speed;

        const hitsPaddle =
          pkt.y + pkt.radius >= paddleY &&
          pkt.y - pkt.radius <= paddleY + PADDLE_HEIGHT &&
          pkt.x >= paddleX - 4 &&
          pkt.x <= paddleX + PADDLE_WIDTH + 4;

        if (hitsPaddle) {
          currentScore += pkt.isBonus ? 3 : 1;
          setScore(currentScore);
          updateBest(currentScore);
          packets.splice(i, 1);
          continue;
        }

        if (pkt.y - pkt.radius > CANVAS_HEIGHT) {
          missed += 1;
          packets.splice(i, 1);
          if (missed >= 3) {
            isStopped = true;
            setIsGameOver(true);
            break;
          }
          continue;
        }

        // Draw falling packet orb
        ctx.beginPath();
        ctx.arc(pkt.x, pkt.y, pkt.radius, 0, Math.PI * 2);
        ctx.fillStyle = pkt.isBonus ? '#10b981' : '#3b82f6';
        ctx.shadowColor = pkt.isBonus
          ? 'rgba(16, 185, 129, 0.7)'
          : 'rgba(59, 130, 246, 0.7)';
        ctx.shadowBlur = 10;
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      // Draw paddle
      ctx.fillStyle = '#f3f5f8';
      ctx.beginPath();
      ctx.roundRect(paddleX, paddleY, PADDLE_WIDTH, PADDLE_HEIGHT, 5);
      ctx.fill();

      // Draw remaining lives dots (top-right)
      const livesLeft = Math.max(0, 3 - missed);
      for (let life = 0; life < 3; life += 1) {
        ctx.beginPath();
        ctx.arc(CANVAS_WIDTH - 16 - life * 14, 14, 4, 0, Math.PI * 2);
        ctx.fillStyle =
          life < livesLeft ? '#10b981' : 'rgba(255, 255, 255, 0.14)';
        ctx.fill();
      }

      if (!isStopped) {
        rafId = window.requestAnimationFrame(tick);
      }
    }

    spawnPacket();
    rafId = window.requestAnimationFrame(tick);

    return () => {
      isStopped = true;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('touchmove', handleTouchMove);
    };
  }, [gameRunId]);

  function handleRestart(): void {
    setScore(0);
    setIsGameOver(false);
    setGameRunId((prev) => prev + 1);
  }

  return (
    <div className="animate-float-in w-full rounded-2xl border border-white/10 bg-[#12161c]/95 p-4 shadow-2xl shadow-black/40">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Gamepad2 className="h-4 w-4 text-blue-400" />
          <span className="text-xs font-semibold text-[#f3f5f8]">
            Packet Catch
          </span>
          {isTransferring ? (
            <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] font-medium text-blue-300">
              Transfer running in background
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-3">
          <span className="font-mono text-xs text-[#f3f5f8]">
            Score {score}
          </span>
          <span className="inline-flex items-center gap-1 font-mono text-xs text-emerald-400">
            <Trophy className="h-3 w-3" />
            {bestScore}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close mini-game"
            className="flex h-6 w-6 items-center justify-center rounded-full bg-white/[0.06] text-[#8b95a5] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="relative overflow-hidden rounded-xl border border-white/[0.07] bg-[#090b0e]">
        <canvas
          ref={canvasRef}
          width={CANVAS_WIDTH}
          height={CANVAS_HEIGHT}
          className="block h-auto w-full touch-none select-none"
        />

        {isGameOver ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-[#090b0e]/85 backdrop-blur-xs">
            <p className="text-sm font-semibold text-white">
              Score: {score}
            </p>
            <button
              type="button"
              onClick={handleRestart}
              className="inline-flex items-center gap-1.5 rounded-full bg-blue-500 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-400"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Play Again
            </button>
          </div>
        ) : null}
      </div>

      <p className="mt-2 text-center text-[11px] text-[#8b95a5]">
        Move mouse, drag finger, or use ← → keys to catch blue &amp; green
        packets
      </p>
    </div>
  );
}
