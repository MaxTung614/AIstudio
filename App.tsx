import React, { useState } from 'react';
import { Dropzone } from './components/Dropzone';
import { SpriteEditor } from './components/SpriteEditor';
import { Frame } from './types';
// @ts-ignore
import { parseGIF, decompressFrames } from 'gifuct-js';

// Helper to load an image file into an HTMLImageElement
const loadImage = (file: File): Promise<Frame> => {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.src = url;
    img.onload = () => {
      resolve({
        id: Math.random().toString(36).substr(2, 9),
        file,
        image: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        name: file.name
      });
    };
    img.onerror = reject;
  });
};

// Helper to extract frames from a GIF
const processGif = async (file: File): Promise<Frame[]> => {
  const arrayBuffer = await file.arrayBuffer();
  const gif = parseGIF(arrayBuffer);
  const frames = decompressFrames(gif, true);

  const loadedFrames: Frame[] = [];
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  
  if (!ctx) return [];

  // Set canvas size to GIF logical screen size
  canvas.width = gif.lsd.width;
  canvas.height = gif.lsd.height;

  // Cache for disposal type 3 (restore to previous)
  let previousImageData: ImageData | null = null;

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const { width, height, top, left } = frame.dims;

    // Save current state if next disposal is 3 (Restore Previous)
    if (frame.disposalType === 3) {
      previousImageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    }

    // Prepare patch data
    if (frame.patch.length > 0) {
        const patchData = new ImageData(
            new Uint8ClampedArray(frame.patch),
            width,
            height
        );

        // Draw patch to a temp canvas first to handle offset/composition
        const tempCanvas = document.createElement('canvas');
        tempCanvas.width = width;
        tempCanvas.height = height;
        const tempCtx = tempCanvas.getContext('2d');
        tempCtx?.putImageData(patchData, 0, 0);
        
        // Draw temp canvas to main canvas
        ctx.drawImage(tempCanvas, left, top);
    }

    // Capture frame as a new Image object
    const frameImage = new Image();
    frameImage.src = canvas.toDataURL('image/png');
    await new Promise((resolve) => { frameImage.onload = resolve; });

    loadedFrames.push({
      id: `${file.name}_${i}_${Math.random().toString(36).substr(2,5)}`,
      file: file, 
      image: frameImage,
      width: canvas.width,
      height: canvas.height,
      name: `${file.name} (第 ${i + 1} 帧)`
    });

    // Handle Disposal (prepare for next frame)
    if (frame.disposalType === 2) {
      // Restore to background (transparent)
      ctx.clearRect(left, top, width, height);
    } else if (frame.disposalType === 3 && previousImageData) {
      // Restore to previous
      ctx.putImageData(previousImageData, 0, 0);
    }
  }

  return loadedFrames;
};

// Helper to extract frames from Video (MP4/MOV)
const processVideo = async (file: File): Promise<Frame[]> => {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = "anonymous";
    
    // Create URL for video
    const url = URL.createObjectURL(file);
    video.src = url;

    const frames: Frame[] = [];
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    if (!ctx) {
      reject(new Error("Could not create canvas context"));
      return;
    }

    // When metadata loads, we know dimensions and duration
    video.onloadedmetadata = async () => {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      
      const duration = video.duration;
      // Capture rate: 30 fps to ensure smoother animation capture
      // Previous 0.1 (10fps) was too low causing missing frames
      const fps = 30;
      const interval = 1 / fps; 
      let currentTime = 0;

      const seekResolve = () => new Promise<void>(r => {
        const handler = () => {
          video.removeEventListener('seeked', handler);
          r();
        };
        video.addEventListener('seeked', handler);
      });

      try {
        let frameIndex = 0;
        // Use a small epsilon to ensure we don't miss the last frame due to float rounding
        while (currentTime < duration + 0.001) {
          video.currentTime = currentTime;
          await seekResolve();

          // Draw video frame to canvas
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

          // Create image
          const frameImage = new Image();
          frameImage.src = canvas.toDataURL('image/png');
          await new Promise((r) => { frameImage.onload = r; });

          frames.push({
             id: `${file.name}_${frameIndex}_${Math.random().toString(36).substr(2,5)}`,
             file: file,
             image: frameImage,
             width: video.videoWidth,
             height: video.videoHeight,
             name: `${file.name} (第 ${frameIndex + 1} 帧)`
          });

          currentTime += interval;
          frameIndex++;
        }
        
        URL.revokeObjectURL(url);
        resolve(frames);

      } catch (e) {
        URL.revokeObjectURL(url);
        reject(e);
      }
    };

    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to load video"));
    };
  });
};

const App: React.FC = () => {
  const [frames, setFrames] = useState<Frame[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const handleFilesSelected = async (files: File[]) => {
    setIsLoading(true);
    try {
      // Sort files alphabetically
      const sortedFiles = files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
      
      const processedResults = await Promise.all(sortedFiles.map(async (file) => {
        if (file.type === 'image/gif') {
          return processGif(file);
        } else if (file.type.startsWith('video/')) {
          return processVideo(file);
        } else {
          return loadImage(file);
        }
      }));

      // Flatten because processGif/processVideo returns Frame[] and loadImage returns Frame
      const newFrames = processedResults.flat();
      setFrames(newFrames);
    } catch (error) {
      console.error("Failed to load files", error);
      alert("部分文件加载失败，请确保它们是有效的媒体文件。");
    } finally {
      setIsLoading(false);
    }
  };

  const handleReset = () => {
    // Cleanup object URLs to avoid memory leaks
    frames.forEach(f => {
       if (f.image.src.startsWith('blob:')) {
         URL.revokeObjectURL(f.image.src);
       }
    });
    setFrames([]);
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-900 text-slate-200 font-sans selection:bg-indigo-500/30">
      {/* Header */}
      <header className="bg-slate-900/80 backdrop-blur-md border-b border-slate-800 sticky top-0 z-50">
        <div className="w-full max-w-[98%] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
             <div className="w-8 h-8 bg-indigo-600 rounded-lg flex items-center justify-center shadow-lg shadow-indigo-500/20">
               <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
               </svg>
             </div>
             <h1 className="text-lg font-bold text-white tracking-tight">精灵图<span className="text-indigo-500">一键打包</span></h1>
          </div>
          <a href="https://ai.google.dev/" target="_blank" rel="noreferrer" className="text-xs font-medium text-slate-500 hover:text-indigo-400 transition-colors">
            由 Gemini 驱动
          </a>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 p-4 lg:p-6 overflow-hidden">
        <div className="w-full max-w-[98%] mx-auto h-full flex flex-col">
          {frames.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center animate-in fade-in zoom-in duration-500">
              <div className="max-w-xl w-full text-center mb-8">
                <h2 className="text-4xl font-bold text-white mb-4">轻松制作完美精灵图</h2>
                <p className="text-slate-400 text-lg">
                  上传您的图片序列 (PNG, JPG)、GIF 动图或视频 (MP4, MOV)。我们将自动为您排列生成网格。
                </p>
              </div>
              
              <div className="w-full max-w-2xl">
                {isLoading ? (
                  <div className="h-64 border-2 border-slate-700 rounded-xl flex items-center justify-center bg-slate-800/50">
                    <div className="flex flex-col items-center gap-3">
                      <div className="w-8 h-8 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin"></div>
                      <span className="text-slate-400">正在处理媒体文件...</span>
                    </div>
                  </div>
                ) : (
                  <Dropzone onFilesSelected={handleFilesSelected} />
                )}
              </div>

              <div className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-6 text-left max-w-4xl w-full">
                <div className="bg-slate-800/50 p-4 rounded-lg border border-slate-700/50">
                  <div className="w-10 h-10 bg-indigo-500/10 rounded-lg flex items-center justify-center mb-3 text-indigo-400">
                    <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 4l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" /></svg>
                  </div>
                  <h3 className="font-semibold text-white mb-1">统一比例</h3>
                  <p className="text-sm text-slate-400">画面在统一单元格中居中，拒绝拉伸变形。</p>
                </div>
                 <div className="bg-slate-800/50 p-4 rounded-lg border border-slate-700/50">
                  <div className="w-10 h-10 bg-pink-500/10 rounded-lg flex items-center justify-center mb-3 text-pink-400">
                    <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17V7m0 10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h2a2 2 0 012 2m0 10a2 2 0 002 2h2a2 2 0 002-2M9 7a2 2 0 012-2h2a2 2 0 012 2m0 10V7m0 10a2 2 0 002 2h2a2 2 0 002-2V7a2 2 0 00-2-2h-2a2 2 0 00-2 2" /></svg>
                  </div>
                  <h3 className="font-semibold text-white mb-1">智能网格</h3>
                  <p className="text-sm text-slate-400">自动计算最佳行列布局。</p>
                </div>
                 <div className="bg-slate-800/50 p-4 rounded-lg border border-slate-700/50">
                  <div className="w-10 h-10 bg-emerald-500/10 rounded-lg flex items-center justify-center mb-3 text-emerald-400">
                    <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19.428 15.428a2 2 0 00-1.022-.547l-2.384-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z" /></svg>
                  </div>
                  <h3 className="font-semibold text-white mb-1">AI 智能分析</h3>
                  <p className="text-sm text-slate-400">使用 Gemini 识别并描述您的角色动画。</p>
                </div>
              </div>
            </div>
          ) : (
            <SpriteEditor 
              frames={frames} 
              onReset={handleReset} 
              onUpdateFrames={setFrames}
            />
          )}
        </div>
      </main>
    </div>
  );
};

export default App;