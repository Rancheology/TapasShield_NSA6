import React, { useState, useEffect, useRef } from 'react';
import { Presentation, ChevronLeft, ChevronRight, Download, Maximize2, Minimize2, Play, Pause } from 'lucide-react';

const SLIDE_COUNT = 15;

export const PitchDeckView: React.FC = () => {
  const [currentSlide, setCurrentSlide] = useState<number>(1);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const playerRef = useRef<HTMLDivElement>(null);

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        setCurrentSlide(prev => (prev < 15 ? prev + 1 : 1));
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        setCurrentSlide(prev => (prev > 1 ? prev - 1 : 15));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setCurrentSlide(1);
      } else if (e.key === 'End') {
        e.preventDefault();
        setCurrentSlide(SLIDE_COUNT);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Slideshow auto-advance
  useEffect(() => {
    let timer: any;
    if (isPlaying) {
      timer = setInterval(() => {
        setCurrentSlide(prev => (prev < 15 ? prev + 1 : 1));
      }, 8000);
    }
    return () => clearInterval(timer);
  }, [isPlaying]);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      playerRef.current?.requestFullscreen?.();
      setIsFullscreen(true);
    } else {
      document.exitFullscreen?.();
      setIsFullscreen(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-4 bg-[#1E293B]/80 rounded-2xl border border-gray-700/80 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
            <Presentation className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              National Startup Awards 6.0 Official Pitch Deck
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                15 SLIDES
              </span>
            </h2>
            <p className="text-xs text-gray-400">
              Slide {currentSlide} of 15
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Slideshow Play/Pause */}
          <button
            onClick={() => setIsPlaying(!isPlaying)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all border ${
              isPlaying
                ? 'bg-amber-600 text-black border-amber-500 shadow-md shadow-amber-900/30'
                : 'bg-gray-800 text-gray-300 border-gray-700 hover:text-white hover:bg-gray-750'
            }`}
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isPlaying ? 'Pause' : 'Auto Play'}</span>
          </button>

          {/* Download Final .PPTX */}
          <a
            href="/deck/TapasShield_NSA6_Final_Deck.pptx"
            download="TapasShield_NSA6_Final_Deck.pptx"
            className="px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 bg-emerald-600 text-black border border-emerald-500 hover:bg-emerald-500 transition-all shadow-md shadow-emerald-900/30"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Deck .PPTX</span>
          </a>

          {/* Download Vector Master PDF */}
          <a
            href="/deck/TapasShield_NSA6_Final_Deck.pdf"
            download="TapasShield_NSA6_Final_Deck.pdf"
            className="px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 bg-sky-600 text-black border border-sky-500 hover:bg-sky-500 transition-all shadow-md shadow-sky-900/30"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Master .PDF</span>
          </a>

          {/* Download Standalone Visual User Guide PDF */}
          <a
            href="/deck/TapasShield_Visual_User_Guide.pdf"
            download="TapasShield_Visual_User_Guide.pdf"
            className="px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 bg-purple-600 text-white border border-purple-500 hover:bg-purple-500 transition-all shadow-md shadow-purple-900/30"
          >
            <Download className="w-3.5 h-3.5" />
            <span>User Guide .PDF</span>
          </a>

          {/* Fullscreen Toggle */}
          <button
            onClick={toggleFullscreen}
            className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 transition-all border border-gray-700"
            title="Toggle Fullscreen"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* 2. Main 16:9 Presentation Frame */}
      <div 
        ref={playerRef}
        className="relative w-full aspect-[16/9] max-h-[860px] bg-[#090D16] rounded-2xl border border-gray-800 shadow-2xl overflow-hidden flex flex-col justify-between"
      >
          <div className="relative w-full h-full flex flex-col justify-between p-2 sm:p-4 bg-black">
            <div className="relative w-full h-full flex items-center justify-center overflow-hidden rounded-xl">
              <img
                src={`/deck/slide_${String(currentSlide).padStart(2, '0')}.png`}
                alt={`TapasShield NSA 6.0 Slide ${currentSlide}`}
                className="w-full h-full object-contain"
              />
            </div>
            
            {/* Quick Floating Navigation Bar */}
            <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex items-center gap-4 px-4 py-2 bg-[#090E17]/90 backdrop-blur-md border border-gray-700/80 rounded-full shadow-2xl z-20">
              <button
                onClick={() => setCurrentSlide(prev => (prev > 1 ? prev - 1 : 15))}
                className="p-1.5 rounded-full hover:bg-gray-800 text-gray-300 hover:text-white transition-all"
                title="Previous Slide"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-mono text-xs font-bold text-emerald-400">
                SLIDE {String(currentSlide).padStart(2, '0')} / 15
              </span>
              <button
                onClick={() => setCurrentSlide(prev => (prev < 15 ? prev + 1 : 1))}
                className="p-1.5 rounded-full hover:bg-gray-800 text-gray-300 hover:text-white transition-all"
                title="Next Slide"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
      </div>
    </div>
  );
};
