export interface Frame {
  id: string;
  file: File;
  image: HTMLImageElement;
  width: number;
  height: number;
  name: string;
}

export interface SpriteConfig {
  columns: number;
  padding: number;
  backgroundColor: string; // 'transparent' | hex
  forceSquare: boolean;
}

export enum LoadingState {
  IDLE,
  LOADING,
  SUCCESS,
  ERROR
}
