/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef } from 'react';
import { PizzaTowerGame } from './engine/PizzaTowerGame';
import { PlatformAdapter } from './platform/PlatformAdapter';

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const adapter = new PlatformAdapter(canvas);
    const game = new PizzaTowerGame(adapter);
    game.start();

    return () => {
      game.destroy();
      adapter.destroy();
    };
  }, []);

  return (
    <main className="w-screen h-screen flex items-center justify-center bg-[#120c0a] overflow-hidden">
      <canvas
        ref={canvasRef}
        className="block shadow-2xl rounded-none sm:rounded-2xl cursor-pointer touch-none"
      />
    </main>
  );
}
