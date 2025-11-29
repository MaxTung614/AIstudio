import React, { useEffect, useRef, useState, useMemo } from 'react';
import { Frame, SpriteConfig } from '../types';
import { analyzeSpriteSheet } from '../services/geminiService';

interface SpriteEditorProps {
  frames: Frame[];
  onReset: () => void;
  onUpdateFrames: (frames: Frame[]) => void;
}

const TARGET_RATIOS = [
  { label: '1:1', value: 1.0 },
  { label: '4:5', value: 0.8 },
  { label: '5:4', value: 1.25 },
  { label: '3:4', value: 0.75 },
  { label: '4:3', value: 1.333 },
  { label: '9:16', value: 0.5625 },
  { label: '16:9', value: 1.777 },
  { label: '2:3', value: 0.666 },
  { label: '3:2', value: 1.5 },
];

export const SpriteEditor: React.FC<SpriteEditorProps> = ({ frames, onReset, onUpdateFrames }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Store original frames to allow non-destructive filtering/restoration
  const originalFramesRef = useRef<Frame[]>(frames);

  const [config, setConfig] = useState<SpriteConfig>({
    columns: 1, // Will be auto-calculated
    padding: 0,
    backgroundColor: 'transparent',
    forceSquare: false,
  });
  
  const [aiAnalysis, setAiAnalysis] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [currentRatioLabel, setCurrentRatioLabel] = useState<string>('');
  const [exportFormat, setExportFormat] = useState<'png' | 'jpg'>('png');
  const [viewMode, setViewMode] = useState<'fit' | 'actual'>('fit');
  
  // New features
  const [forceAspectRatio, setForceAspectRatio] = useState<number | null>(null);
  const [showSeparators, setShowSeparators] = useState<boolean>(false);
  
  // Crop state (Pixels to remove from each side). Negative values = Padding.
  const [crop, setCrop] = useState({ top: 0, right: 0, bottom: 0, left: 0 });

  // Determine standard cell size based on largest dimensions in the set MINUS crop (or PLUS padding)
  const cellDimensions = useMemo(() => {
    if (frames.length === 0) return { width: 0, height: 0 };
    const maxWidth = Math.max(...frames.map(f => f.width));
    const maxHeight = Math.max(...frames.map(f => f.height));
    
    // Apply crop to dimensions. 
    // If crop is positive, dimension shrinks.
    // If crop is negative (padding), dimension grows.
    const effectiveWidth = Math.max(1, maxWidth - crop.left - crop.right);
    const effectiveHeight = Math.max(1, maxHeight - crop.top - crop.bottom);

    return { width: effectiveWidth, height: effectiveHeight };
  }, [frames, crop]);

  // Auto-calculate best layout when frames load (only run if columns is 1/default to prevent overriding user interaction)
  useEffect(() => {
    if (frames.length === 0) return;
    
    // We only auto-calculate if the user hasn't likely manually set it yet (basic heuristic)
    // Or just always recalculate if frames change significantly (length)
  }, [frames.length]);
  
  // Re-running auto-calc logic separately to allow manual override but provide good default
  useEffect(() => {
     if (frames.length === 0) return;
     const { width: w, height: h } = cellDimensions;
     if (w === 0 || h === 0) return;
 
     let bestCols = Math.ceil(Math.sqrt(frames.length));
     let minScore = Number.MAX_VALUE;
 
     for (let c = 1; c <= frames.length; c++) {
       const r = Math.ceil(frames.length / c);
       const gridW = c * w;
       const gridH = r * h;
       const currentRatio = gridW / gridH;
 
       let closestDist = Number.MAX_VALUE;
       for (const target of TARGET_RATIOS) {
         const dist = Math.abs(currentRatio - target.value);
         if (dist < closestDist) {
           closestDist = dist;
         }
       }
 
       const totalCells = c * r;
       const emptyCells = totalCells - frames.length;
       const compactPenalty = Math.abs(1 - currentRatio) * 0.1;
       
       const score = (closestDist * 100) + (emptyCells * 0.5) + compactPenalty;
 
       if (score < minScore) {
         minScore = score;
         bestCols = c;
       }
     }
 
     setConfig(prev => ({ ...prev, columns: bestCols }));
  }, [frames.length, cellDimensions.width, cellDimensions.height]); // Rerun when frames count changes or dimensions change (crop)

  // Calculate layout
  const layout = useMemo(() => {
    const count = frames.length;
    const cols = Math.max(1, config.columns);
    const rows = Math.ceil(count / cols);
    
    // Base dimensions from content + user manual padding
    const baseCellW = cellDimensions.width + config.padding * 2;
    const baseCellH = cellDimensions.height + config.padding * 2;

    const baseTotalWidth = cols * baseCellW;
    const baseTotalHeight = rows * baseCellH;
    
    let finalCellW = baseCellW;
    let finalCellH = baseCellH;
    let finalTotalWidth = baseTotalWidth;
    let finalTotalHeight = baseTotalHeight;

    // Force Aspect Ratio Logic
    if (forceAspectRatio) {
      const currentRatio = baseTotalWidth / baseTotalHeight;

      if (Math.abs(currentRatio - forceAspectRatio) > 0.01) {
        if (currentRatio < forceAspectRatio) {
          // Current is too tall (ratio too small). Needs to be wider.
          // Target Width = Height * TargetRatio
          const targetWidth = baseTotalHeight * forceAspectRatio;
          const extraTotalWidth = targetWidth - baseTotalWidth;
          const extraPerCell = extraTotalWidth / cols;
          
          finalCellW = baseCellW + extraPerCell;
          finalTotalWidth = targetWidth;
        } else {
          // Current is too wide (ratio too big). Needs to be taller.
          // Target Height = Width / TargetRatio
          const targetHeight = baseTotalWidth / forceAspectRatio;
          const extraTotalHeight = targetHeight - baseTotalHeight;
          const extraPerCell = extraTotalHeight / rows;
          
          finalCellH = baseCellH + extraPerCell;
          finalTotalHeight = targetHeight;
        }
      }
    }

    // Determine closest label for display
    const ratio = finalTotalWidth / finalTotalHeight;
    let bestLabel = '自定义';
    let minDiff = 0.1; // threshold
    
    for (const target of TARGET_RATIOS) {
      if (Math.abs(ratio - target.value) < minDiff) {
        minDiff = Math.abs(ratio - target.value);
        bestLabel = target.label;
      }
    }

    return { 
      cols, 
      rows, 
      cellW: finalCellW, 
      cellH: finalCellH, 
      width: finalTotalWidth, 
      height: finalTotalHeight, 
      label: bestLabel 
    };
  }, [frames.length, config.columns, config.padding, cellDimensions, forceAspectRatio]);

  useEffect(() => {
    setCurrentRatioLabel(layout.label);
  }, [layout.label]);

  // Draw Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Set canvas size
    canvas.width = layout.width;
    canvas.height = layout.height;

    // Background
    if (config.backgroundColor === 'transparent') {
      ctx.clearRect(0, 0, layout.width, layout.height);
    } else {
      ctx.fillStyle = config.backgroundColor;
      ctx.fillRect(0, 0, layout.width, layout.height);
    }

    // Draw frames
    frames.forEach((frame, index) => {
      const col = index % layout.cols;
      const row = Math.floor(index / layout.cols);

      const x = col * layout.cellW;
      const y = row * layout.cellH;

      // --- Advanced Crop/Padding Logic ---
      
      // 1. Determine Source Rectangle (What part of the image to read)
      // Positive crop = trim (start further in, width smaller)
      // Negative crop = padding (no effect on source rect start, only dest offset)
      
      const trimLeft = Math.max(0, crop.left);
      const trimRight = Math.max(0, crop.right);
      const trimTop = Math.max(0, crop.top);
      const trimBottom = Math.max(0, crop.bottom);

      // The width/height to read from source image
      const srcDrawW = Math.max(0, frame.width - trimLeft - trimRight);
      const srcDrawH = Math.max(0, frame.height - trimTop - trimBottom);

      if (srcDrawW <= 0 || srcDrawH <= 0) return;

      // 2. Determine Destination Offset (Where to put it in the cell)
      
      // Calculate padding amounts (Negative crop values)
      const padLeft = Math.max(0, -crop.left);
      const padTop = Math.max(0, -crop.top);
      // const padRight = Math.max(0, -crop.right); // Affects total width calculation in cellDimensions, but not needed for dest coordinate
      // const padBottom = Math.max(0, -crop.bottom);

      // The "Effective Size" of this frame after applying all crops/pads
      // This matches the logic used in cellDimensions calculation
      const effectiveFrameW = frame.width - crop.left - crop.right;
      const effectiveFrameH = frame.height - crop.top - crop.bottom;

      // Center the effective frame area within the final grid cell
      // layout.cellW might be larger than effectiveFrameW due to Force Aspect Ratio or Manual config.padding
      const cellXOffset = (layout.cellW - effectiveFrameW) / 2;
      const cellYOffset = (layout.cellH - effectiveFrameH) / 2;

      // Final Destination Coordinates on Canvas
      // Cell Start + Centering Offset + Padding Offset
      const destX = x + cellXOffset + padLeft;
      const destY = y + cellYOffset + padTop;

      ctx.drawImage(
        frame.image,
        trimLeft, trimTop, srcDrawW, srcDrawH,
        destX, destY, srcDrawW, srcDrawH
      );
    });

    // Draw Grid Separators
    if (showSeparators) {
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 2; // Fixed width for visibility

      // Vertical lines
      for (let i = 1; i < layout.cols; i++) {
        const x = i * layout.cellW;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, layout.height);
        ctx.stroke();
      }

      // Horizontal lines
      for (let i = 1; i < layout.rows; i++) {
        const y = i * layout.cellH;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(layout.width, y);
        ctx.stroke();
      }
    }

  }, [frames, layout, config, cellDimensions, crop, showSeparators]);

  const handleDownload = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    
    const link = document.createElement('a');
    link.download = `spritesheet.${exportFormat}`;
    const mimeType = exportFormat === 'png' ? 'image/png' : 'image/jpeg';
    link.href = canvas.toDataURL(mimeType, 0.9);
    link.click();
  };

  const handleAnalyze = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    
    setIsAnalyzing(true);
    setAiAnalysis(null);
    try {
      const base64 = canvas.toDataURL('image/png');
      const result = await analyzeSpriteSheet(base64);
      setAiAnalysis(result);
    } catch (err) {
      setAiAnalysis("分析失败，请检查您的 API Key。");
    } finally {
      setIsAnalyzing(false);
    }
  };

  // Frame Reduction Logic
  const reduceFrames = (keep: 'all' | '1/2' | '1/3' | '2/3') => {
     // Always filter from the original set to ensure operations aren't destructive recursively
     const source = originalFramesRef.current;
     
     if (keep === 'all') {
       onUpdateFrames(source);
       return;
     }

     let newFrames: Frame[] = [];
     if (keep === '1/2') {
       // Keep every 2nd frame (0, 2, 4...)
       newFrames = source.filter((_, i) => i % 2 === 0);
     } else if (keep === '1/3') {
       // Keep every 3rd frame (0, 3, 6...)
       newFrames = source.filter((_, i) => i % 3 === 0);
     } else if (keep === '2/3') {
       // Remove every 3rd frame (Keep 0, 1, 3, 4...)
       newFrames = source.filter((_, i) => (i + 1) % 3 !== 0);
     }
     onUpdateFrames(newFrames);
  };

  return (
    <div className="flex flex-col lg:flex-row gap-6 h-full min-h-0">
      {/* Controls Sidebar */}
      <div className="w-full lg:w-80 flex flex-col gap-6 bg-slate-800/50 p-6 rounded-xl border border-slate-700 h-fit shrink-0 overflow-y-auto max-h-full">
        
        <div className="pb-4 border-b border-slate-700">
          <h2 className="text-xl font-bold text-white mb-1">设置</h2>
          <div className="flex justify-between items-end">
            <p className="text-xs text-slate-400">
              {frames.length} 帧 • {Math.round(layout.width)}x{Math.round(layout.height)}px
            </p>
            {currentRatioLabel && (
              <div className="flex flex-col items-end">
                <span className="text-[10px] text-slate-500 mb-0.5 uppercase tracking-wider">长宽比</span>
                <span className="text-xs font-mono bg-indigo-500/20 text-indigo-300 px-2 py-0.5 rounded border border-indigo-500/30">
                  {currentRatioLabel}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Frame Management */}
        <div className="pb-4 border-b border-slate-700">
          <label className="text-sm font-medium text-slate-300 mb-2 block">减少帧数</label>
          <div className="flex gap-2">
             <button onClick={() => reduceFrames('all')} className="px-3 py-1.5 text-xs bg-slate-700 hover:bg-slate-600 border border-slate-600 rounded text-slate-300 font-medium" title="恢复所有帧">
               全部
             </button>
             <button onClick={() => reduceFrames('2/3')} className="flex-1 py-1.5 text-xs bg-slate-700 hover:bg-slate-600 border border-slate-600 rounded text-slate-300" title="保留 66% 的帧">
               2/3
             </button>
             <button onClick={() => reduceFrames('1/2')} className="flex-1 py-1.5 text-xs bg-slate-700 hover:bg-slate-600 border border-slate-600 rounded text-slate-300" title="保留 50% 的帧">
               1/2
             </button>
             <button onClick={() => reduceFrames('1/3')} className="flex-1 py-1.5 text-xs bg-slate-700 hover:bg-slate-600 border border-slate-600 rounded text-slate-300" title="保留 33% 的帧">
               1/3
             </button>
          </div>
        </div>

        {/* Crop Controls */}
        <div className="pb-4 border-b border-slate-700">
          <div className="flex justify-between items-center mb-2">
             <label className="text-sm font-medium text-slate-300">裁剪 / 填充</label>
             <span className="text-[10px] text-slate-500">负值 = 填充</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
             <div>
                <span className="text-[10px] text-slate-500 uppercase">上</span>
                <input 
                  type="number" value={crop.top} 
                  onChange={(e) => setCrop({...crop, top: Number(e.target.value)})}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-sm"
                />
             </div>
             <div>
                <span className="text-[10px] text-slate-500 uppercase">下</span>
                <input 
                  type="number" value={crop.bottom} 
                  onChange={(e) => setCrop({...crop, bottom: Number(e.target.value)})}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-sm"
                />
             </div>
             <div>
                <span className="text-[10px] text-slate-500 uppercase">左</span>
                <input 
                  type="number" value={crop.left} 
                  onChange={(e) => setCrop({...crop, left: Number(e.target.value)})}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-sm"
                />
             </div>
             <div>
                <span className="text-[10px] text-slate-500 uppercase">右</span>
                <input 
                  type="number" value={crop.right} 
                  onChange={(e) => setCrop({...crop, right: Number(e.target.value)})}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-sm"
                />
             </div>
          </div>
        </div>

        {/* Force Aspect Ratio */}
        <div className="pb-4 border-b border-slate-700">
           <label className="text-sm font-medium text-slate-300 mb-2 block">强制输出比例</label>
           <select 
              className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1.5 text-sm text-slate-200 mb-2"
              value={forceAspectRatio || ''}
              onChange={(e) => setForceAspectRatio(e.target.value ? parseFloat(e.target.value) : null)}
           >
              <option value="">自动 (原始比例)</option>
              {TARGET_RATIOS.map(r => (
                 <option key={r.value} value={r.value}>{r.label}</option>
              ))}
           </select>
           <div className="flex items-center gap-2">
              <input 
                type="checkbox" 
                id="showSeparators" 
                checked={showSeparators} 
                onChange={(e) => setShowSeparators(e.target.checked)}
                className="w-4 h-4 rounded bg-slate-900 border-slate-700 accent-indigo-500" 
              />
              <label htmlFor="showSeparators" className="text-xs text-slate-400 select-none cursor-pointer">
                 绘制黑色分隔线
              </label>
           </div>
        </div>

        {/* Columns Slider */}
        <div>
          <div className="flex justify-between mb-2">
            <label className="text-sm font-medium text-slate-300">列数</label>
            <span className="text-sm font-mono text-indigo-400">{config.columns}</span>
          </div>
          <input
            type="range"
            min="1"
            max={frames.length}
            value={config.columns}
            onChange={(e) => setConfig({ ...config, columns: parseInt(e.target.value) })}
            className="w-full h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-indigo-500"
          />
           <div className="flex justify-between text-[10px] text-slate-500 mt-1">
            <span>行数: {Math.ceil(frames.length / config.columns)}</span>
            <span>单元格: {Math.round(layout.cellW)}x{Math.round(layout.cellH)}px</span>
          </div>
        </div>

        {/* Padding Slider */}
        <div>
          <div className="flex justify-between mb-2">
            <label className="text-sm font-medium text-slate-300">间距 (px)</label>
            <span className="text-sm font-mono text-indigo-400">{config.padding}</span>
          </div>
          <input
            type="range"
            min="0"
            max="50"
            value={config.padding}
            onChange={(e) => setConfig({ ...config, padding: parseInt(e.target.value) })}
            className="w-full h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-indigo-500"
          />
        </div>

        {/* Background Color */}
        <div>
          <label className="text-sm font-medium text-slate-300 mb-2 block">背景颜色</label>
          <div className="flex gap-2">
            <button
              onClick={() => setConfig({ ...config, backgroundColor: 'transparent' })}
              className={`w-8 h-8 rounded border ${config.backgroundColor === 'transparent' ? 'border-indigo-500 ring-2 ring-indigo-500/30' : 'border-slate-600'}`}
              style={{
                backgroundImage: 'conic-gradient(#cbd5e1 90deg, #fff 90deg 180deg, #cbd5e1 180deg 270deg, #fff 270deg)',
                backgroundSize: '8px 8px'
              }}
              title="透明"
            />
            <button
              onClick={() => setConfig({ ...config, backgroundColor: '#000000' })}
              className={`w-8 h-8 rounded border bg-black ${config.backgroundColor === '#000000' ? 'border-indigo-500 ring-2 ring-indigo-500/30' : 'border-slate-600'}`}
              title="黑色"
            />
            <button
              onClick={() => setConfig({ ...config, backgroundColor: '#ffffff' })}
              className={`w-8 h-8 rounded border bg-white ${config.backgroundColor === '#ffffff' ? 'border-indigo-500 ring-2 ring-indigo-500/30' : 'border-slate-600'}`}
              title="白色"
            />
            <button
              onClick={() => setConfig({ ...config, backgroundColor: '#00ff00' })}
              className={`w-8 h-8 rounded border bg-green-500 ${config.backgroundColor === '#00ff00' ? 'border-indigo-500 ring-2 ring-indigo-500/30' : 'border-slate-600'}`}
              title="绿幕"
            />
             <button
              onClick={() => setConfig({ ...config, backgroundColor: '#ff00ff' })}
              className={`w-8 h-8 rounded border bg-fuchsia-500 ${config.backgroundColor === '#ff00ff' ? 'border-indigo-500 ring-2 ring-indigo-500/30' : 'border-slate-600'}`}
              title="品红"
            />
          </div>
        </div>

        {/* Export Format Selector */}
        <div>
           <label className="text-sm font-medium text-slate-300 mb-2 block">导出格式</label>
           <div className="flex bg-slate-900/50 p-1 rounded-lg border border-slate-700">
             <button
               onClick={() => setExportFormat('png')}
               className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-all ${exportFormat === 'png' ? 'bg-indigo-600 text-white shadow-lg' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'}`}
             >
               PNG
             </button>
             <button
               onClick={() => setExportFormat('jpg')}
               className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-all ${exportFormat === 'jpg' ? 'bg-indigo-600 text-white shadow-lg' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'}`}
             >
               JPG
             </button>
           </div>
        </div>

        {/* Actions */}
        <div className="mt-auto pt-6 border-t border-slate-700 flex flex-col gap-3">
           <button
            onClick={handleDownload}
            className="w-full py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
            下载 {exportFormat.toUpperCase()}
          </button>

          <button
            onClick={handleAnalyze}
            disabled={isAnalyzing}
            className="w-full py-2 bg-slate-700 hover:bg-slate-600 disabled:opacity-50 text-slate-200 font-medium rounded-lg transition-colors flex items-center justify-center gap-2"
          >
             {isAnalyzing ? (
               <span className="animate-pulse">分析中...</span>
             ) : (
               <>
                <svg className="w-5 h-5 text-yellow-400" fill="currentColor" viewBox="0 0 20 20">
                  <path d="M13 7H7v6h6V7z" />
                  <path fillRule="evenodd" d="M7 2a1 1 0 012 0v1h2V2a1 1 0 112 0v1h2a2 2 0 012 2v2h1a1 1 0 110 2h-1v2h1a1 1 0 110 2h-1v2a2 2 0 01-2 2h-2v1a1 1 0 11-2 0v-1H9v1a1 1 0 11-2 0v-1H5a2 2 0 01-2-2v-2H2a1 1 0 110-2h1V9H2a1 1 0 010-2h1V5a2 2 0 012-2h2V2zM5 5h10v10H5V5z" clipRule="evenodd" />
                </svg>
                AI 智能分析
               </>
             )}
          </button>
          
          <button
            onClick={onReset}
            className="w-full py-2 text-sm text-slate-500 hover:text-slate-300"
          >
            重新开始
          </button>
        </div>
      </div>

      {/* Preview Area */}
      <div className="flex-1 flex flex-col gap-6 min-w-0">
        {/* Main Canvas Preview */}
        <div className="flex-1 bg-slate-900/50 rounded-xl border border-slate-700 p-1 relative flex flex-col min-h-0 overflow-hidden">
           
           {/* View Controls */}
           <div className="absolute top-3 right-3 z-20 flex bg-slate-800/90 rounded-lg border border-slate-600 p-0.5 shadow-xl">
             <button 
               onClick={() => setViewMode('fit')}
               className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${viewMode === 'fit' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}
             >
               适应
             </button>
             <div className="w-px bg-slate-700 my-1 mx-0.5"></div>
             <button 
               onClick={() => setViewMode('actual')}
               className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${viewMode === 'actual' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}
             >
               1:1 原大
             </button>
           </div>

           {/* Checkerboard background */}
           <div className="absolute inset-0 opacity-20 pointer-events-none z-0" 
               style={{
                 backgroundImage: 'conic-gradient(#334155 90deg, transparent 90deg 180deg, #334155 180deg 270deg, transparent 270deg)',
                 backgroundSize: '20px 20px'
               }} 
           />
           
           {/* Wrapper logic based on View Mode */}
           <div className={`flex-1 w-full h-full relative ${viewMode === 'fit' ? 'flex items-center justify-center overflow-hidden' : 'overflow-auto'}`}>
              <div className={`${viewMode === 'fit' ? 'w-full h-full flex items-center justify-center p-4' : 'min-w-full min-h-full flex items-center justify-center p-8'}`}>
                 <canvas 
                   ref={canvasRef} 
                   className={`relative z-10 shadow-2xl shadow-black ${viewMode === 'fit' ? 'max-w-full max-h-full object-contain' : ''}`}
                   style={{ imageRendering: 'pixelated' }}
                 />
              </div>
           </div>
        </div>

        {/* AI Result */}
        {aiAnalysis && (
          <div className="bg-indigo-900/20 border border-indigo-500/30 p-4 rounded-lg animate-fade-in shrink-0">
            <h3 className="text-indigo-400 font-bold mb-2 flex items-center gap-2">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
              Gemini 分析结果
            </h3>
            <p className="text-slate-300 text-sm whitespace-pre-line">{aiAnalysis}</p>
          </div>
        )}
        
        {/* Frame List Strip */}
        <div className="h-32 bg-slate-800/30 border-t border-slate-700 p-4 overflow-x-auto whitespace-nowrap rounded-b-xl shrink-0">
          {frames.map((frame, idx) => (
            <div key={frame.id} className="inline-block w-24 h-24 bg-slate-800 rounded-lg mr-3 p-2 relative group border border-slate-700">
               <div className="absolute top-1 left-1 bg-black/50 text-white text-[10px] px-1 rounded z-10">{idx + 1}</div>
               
               {/* Visual indicator of Crop if active */}
               <div className="w-full h-full relative overflow-hidden">
                  <img src={frame.image.src} className="w-full h-full object-contain pixelated" alt={frame.name} />
                  {/* Crop Overlay Visualizer in thumbnail - Only show for positive crops to avoid confusion */}
                  {(crop.top > 0 || crop.bottom > 0 || crop.left > 0 || crop.right > 0) && (
                     <div 
                        className="absolute border border-red-500/50 bg-red-500/10"
                        style={{
                           top: `${(crop.top / frame.height) * 100}%`,
                           bottom: `${(crop.bottom / frame.height) * 100}%`,
                           left: `${(crop.left / frame.width) * 100}%`,
                           right: `${(crop.right / frame.width) * 100}%`,
                        }}
                     />
                  )}
               </div>

               <div className="absolute bottom-0 left-0 w-full bg-black/60 text-slate-300 text-[10px] px-1 truncate">
                 {frame.width - crop.left - crop.right}x{frame.height - crop.top - crop.bottom}
               </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};