import { Component, ChangeDetectorRef, OnDestroy, AfterViewInit } from '@angular/core';
import { ElementRef, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import Cropper from 'cropperjs';
import RecordRTC from 'recordrtc';
// import * as fabric from 'fabric';
import {
  Canvas,
  Image,
  PencilBrush,
  Textbox,
  Rect,
  util,
  type FabricObject
} from 'fabric';


@Component({
  selector: 'app-root',
  standalone: true,
  templateUrl: './app.html',
  styleUrl: './app.css',
  imports: [CommonModule]
})
export class App implements OnDestroy, AfterViewInit {
  enablePen() {
    if (!this.fabricCanvas) return;
    this.fabricCanvas.isDrawingMode = true;
    if (this.fabricCanvas.freeDrawingBrush) {
      console.log('Enabling pen mode');
      this.fabricCanvas.freeDrawingBrush.color = 'red';
      this.fabricCanvas.freeDrawingBrush.width = 3;
    }
  }

  disablePen() {
    if (!this.fabricCanvas) return;
    this.fabricCanvas.isDrawingMode = false;
  }
  private recorder!: RecordRTC;
  private screenStream!: MediaStream;
  private microphoneStream!: MediaStream;
  private combinedStream!: MediaStream;
  private isRestoring = false;

  isRecording = false;
  recordedBlob: Blob | null = null;
  videoUrl: string | null = null;
  isScreenshot = false;

  // Cropper properties
  @ViewChild('image') imageElement!: ElementRef<HTMLImageElement>;
  @ViewChild('editCanvas') editCanvasElement!: ElementRef<HTMLCanvasElement>;
  private cropper!: Cropper;
  showCropperModal = false;
  isEditingWithFabric = false;

  // Fabric.js properties
  private fabricCanvas!: Canvas;

  // Add a property to store the initial image URL.
  private initialImageUrl: string | null = null;
  private history: string[] = [];
  private historyIndex = -1;
  isUndoDisabled = true;
  isRedoDisabled = true;

  // Attachment properties
  @ViewChild('fileInput') fileInput!: ElementRef<HTMLInputElement>;
  attachments: { file: File, url: string, name: string, time: string }[] = [];

  constructor(private cdr: ChangeDetectorRef) { }

  ngAfterViewInit() {
    // No need to initialize anything here, as components are initialized when shown
  }

  private saveState() {
    if (!this.fabricCanvas) return;
    if (this.isRestoring) return;

    // Serialize ONLY the drawable objects, not the background
    const objects = this.fabricCanvas.getObjects().map(obj =>
      obj.toObject([
        'left', 'top', 'scaleX', 'scaleY', 'angle', 'opacity', 'flipX', 'flipY',
        'stroke', 'strokeWidth', 'fill', 'width', 'height', 'rx', 'ry', 'path',
        'fontSize', 'fontFamily', 'text', 'textAlign', 'originX', 'originY',
      ])
    );
    const json = JSON.stringify(objects);

    if (this.historyIndex < this.history.length - 1) {
      this.history = this.history.slice(0, this.historyIndex + 1);
    }
    this.history.push(json);
    this.historyIndex++;
    this.updateButtonsState();
  }


  undo() {
    if (this.historyIndex > 0) {
      this.historyIndex--;
      this.loadStateFromHistory();
    }
  }

  redo() {
    if (this.historyIndex < this.history.length - 1) {
      this.historyIndex++;
      this.loadStateFromHistory();
    }
  }

  private async loadStateFromHistory() {
    if (!this.fabricCanvas) return;

    const json = this.history[this.historyIndex];
    const objectsJson: any[] = JSON.parse(json || '[]');

    // Remove only foreground objects; keep backgroundImage intact
    const current = this.fabricCanvas.getObjects().slice();
    this.isRestoring = true;
    current.forEach(o => this.fabricCanvas.remove(o));

    try {
      // Fabric v5: use named 'util', not 'fabric.util'
      const enlivened = await util.enlivenObjects(objectsJson, {}) as FabricObject[];

      this.fabricCanvas.add(...enlivened);
    } finally {
      this.isRestoring = false;
      this.fabricCanvas.requestRenderAll();
      this.updateButtonsState();
    }
  }



  private updateButtonsState() {
    this.isUndoDisabled = this.historyIndex <= 0;
    this.isRedoDisabled = this.historyIndex >= this.history.length - 1;
    this.cdr.detectChanges(); // Force UI update
  }

  async startRecording() {
    try {
      this.isScreenshot = false;
      if (this.videoUrl) {
        URL.revokeObjectURL(this.videoUrl);
        this.videoUrl = null;
        this.recordedBlob = null;
        this.cdr.detectChanges();
      }

      const displayStream = await (navigator.mediaDevices as any).getDisplayMedia({
        video: true,
        audio: true
      });

      const videoTrack = displayStream.getVideoTracks()[0];
      const displaySurface = (videoTrack as any).getSettings ? (videoTrack as any).getSettings().displaySurface : undefined;

      if (displaySurface === 'window' || displaySurface === 'monitor') {
        this.isScreenshot = true;
        const video = document.createElement('video');
        video.srcObject = displayStream;
        video.muted = true;
        video.play();
        video.onloadedmetadata = async () => {
          await new Promise(res => setTimeout(res, 100));
          const canvas = document.createElement('canvas');
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            canvas.toBlob(blob => {
              if (blob) {
                this.recordedBlob = blob;
                if (this.videoUrl) {
                  URL.revokeObjectURL(this.videoUrl);
                }
                this.videoUrl = URL.createObjectURL(blob);
                this.isRecording = false;
                this.cdr.detectChanges();
              }
              displayStream.getTracks().forEach((track: MediaStreamTrack) => track.stop());
            }, 'image/png');
          }
        };
        return;
      } else {
        this.isScreenshot = false;
      }

      let microphoneStream: MediaStream | null = null;
      try {
        microphoneStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (micError) {
        console.warn('Could not access microphone:', micError);
      }

      this.combinedStream = new MediaStream();
      displayStream.getAudioTracks().forEach((track: MediaStreamTrack) => this.combinedStream.addTrack(track));
      displayStream.getVideoTracks().forEach((track: MediaStreamTrack) => this.combinedStream.addTrack(track));
      if (microphoneStream) {
        microphoneStream.getAudioTracks().forEach(track => this.combinedStream.addTrack(track));
        this.microphoneStream = microphoneStream;
      }
      this.screenStream = displayStream;

      this.recorder = new RecordRTC(this.combinedStream, {
        type: 'video',
        mimeType: 'video/webm;codecs=vp9',
      });
      this.recorder.startRecording();
      this.isRecording = true;
      this.cdr.detectChanges();

      this.screenStream.getVideoTracks()[0].addEventListener('ended', () => {
        this.stopRecording();
      });
    } catch (error) {
      console.error('Error starting recording:', error);
      this.isRecording = false;
      this.cdr.detectChanges();
    }
  }

  async stopRecording() {
    try {
      if (!this.recorder) {
        return;
      }

      return new Promise<void>((resolve, reject) => {
        this.recorder.stopRecording(() => {
          setTimeout(() => {
            this.recordedBlob = this.recorder.getBlob();
            if (!this.recordedBlob) {
              return reject(new Error('No blob created'));
            }
            if (this.videoUrl) {
              URL.revokeObjectURL(this.videoUrl);
            }
            this.videoUrl = URL.createObjectURL(this.recordedBlob);
            this.isRecording = false;
            this.stopAllTracks();
            this.cdr.detectChanges();
            resolve();
          }, 100);
        });
      });
    } catch (error) {
      this.isRecording = false;
      this.cdr.detectChanges();
      throw error;
    }
  }
  downloadRecording() {
    if (this.recordedBlob) {
      const a = document.createElement('a');
      a.href = this.videoUrl!;
      a.download = this.isScreenshot ? 'screenshot.png' : 'screen-recording.webm';
      a.click();
    }
  }

  cancelRecording() {
    if (this.videoUrl) {
      URL.revokeObjectURL(this.videoUrl);
      this.videoUrl = null;
    }
    this.recordedBlob = null;
    this.isScreenshot = false;
    this.cdr.detectChanges();
  }

  ngOnDestroy() {
    this.stopAllTracks();
    if (this.videoUrl) {
      URL.revokeObjectURL(this.videoUrl);
    }
    if (this.cropper) {
      this.cropper.destroy();
    }
  }

  private stopAllTracks() {
    if (this.screenStream) {
      this.screenStream.getTracks().forEach((track: MediaStreamTrack) => track.stop());
    }
    if (this.microphoneStream) {
      this.microphoneStream.getTracks().forEach((track: MediaStreamTrack) => track.stop());
    }
    if (this.combinedStream) {
      this.combinedStream.getTracks().forEach((track: MediaStreamTrack) => track.stop());
    }
  }

  // --- Cropper & Fabric.js Editing Functionality ---
  openCropperModal() {
    if (!this.isScreenshot || !this.videoUrl) {
      return;
    }

    this.isEditingWithFabric = false;
    this.showCropperModal = true;
    this.cdr.detectChanges();

    setTimeout(() => {
      if (!this.imageElement) {
        console.error('Image element not found.');
        return;
      }
      this.cropper = new Cropper(this.imageElement.nativeElement, {
        // Cropper options
        viewMode: 1,
        autoCropArea: 0.8,
        movable: false,
        zoomable: false,
        rotatable: false,
        scalable: false,
        background: false,
      });
    }, 0);
  }

  closeCropperModal() {
    this.showCropperModal = false;
    this.isRestoring = false; // optional safety
    if (this.cropper) {
      this.cropper.destroy();
    }
    if (this.fabricCanvas) {
      this.fabricCanvas.dispose();
      this.history = []; // Reset history
      this.historyIndex = -1; // Reset index
      this.initialImageUrl = null; // Reset the image URL
    }
    this.isEditingWithFabric = false;
    this.cdr.detectChanges();
  }

  applyCropped() {
    if (!this.cropper) {
      return;
    }

    this.cropper.getCroppedCanvas().toBlob(blob => {
      if (blob) {
        const newImageUrl = URL.createObjectURL(blob);
        this.recordedBlob = blob;
        if (this.videoUrl) {
          URL.revokeObjectURL(this.videoUrl);
        }
        this.videoUrl = newImageUrl;
        this.isEditingWithFabric = true;
        this.cropper.destroy();
        this.cdr.detectChanges();
        setTimeout(() => {
          this.loadFabricCanvas();
        }, 0);
      } else {
        console.error('Failed to create cropped blob.');
      }
    }, 'image/png');
  }

private async loadFabricCanvas() {
  if (!this.editCanvasElement) {
    console.error('Canvas element not found.');
    return;
  }

  if (this.fabricCanvas) {
    this.fabricCanvas.dispose();
  }

  try {
    // Load the image using Image.fromURL with Promise
    const img = await Image.fromURL(this.videoUrl!);  // This returns a Promise that resolves to the image

    const aspectRatio = img.width / img.height;
    const maxWidth = window.innerWidth * 0.8;
    const maxHeight = window.innerHeight * 0.7;

    let canvasWidth = img.width;
    let canvasHeight = img.height;

    if (canvasWidth > maxWidth || canvasHeight > maxHeight) {
      if (canvasWidth / maxWidth > canvasHeight / maxHeight) {
        canvasWidth = maxWidth;
        canvasHeight = maxWidth / aspectRatio;
      } else {
        canvasHeight = maxHeight;
        canvasWidth = maxHeight * aspectRatio;
      }
    }

    // Initialize the Fabric canvas
    this.fabricCanvas = new Canvas(this.editCanvasElement.nativeElement);
    this.fabricCanvas.setWidth(canvasWidth);
    this.fabricCanvas.setHeight(canvasHeight);

    // Set the loaded image as the background
    img.scaleToWidth(canvasWidth);
    img.scaleToHeight(canvasHeight);
    this.fabricCanvas.set('backgroundImage', img);
    this.fabricCanvas.requestRenderAll();

    // Setup drawing brush
    this.fabricCanvas.isDrawingMode = false;
    if (!this.fabricCanvas.freeDrawingBrush) {
      this.fabricCanvas.freeDrawingBrush = new PencilBrush(this.fabricCanvas);
    }

    // Initialize history for undo/redo
    this.history = [];
    this.historyIndex = -1;
    this.saveState();

    // Record object changes
    this.fabricCanvas.on('path:created', () => this.saveState());
    this.fabricCanvas.on('object:modified', () => this.saveState());
    this.fabricCanvas.on('object:removed', () => this.saveState());

  } catch (error) {
    console.error('Error loading image:', error);
  }
}



  addText() {
    if (!this.fabricCanvas) return;
    this.disablePen();
    const text = new Textbox('Enter text here', {
      left: 200,
      top: 250,
      fontSize: 15,
      width: 250,
      fill: 'red',
    });
    this.fabricCanvas.add(text);
    this.fabricCanvas.setActiveObject(text);
    this.fabricCanvas.requestRenderAll();
    this.saveState(); // <-- add this
  }

  highlightArea() {
    if (!this.fabricCanvas) return;
    this.disablePen();
    const rect = new Rect({
      left: 100,
      top: 100,
      fill: 'transparent',
      stroke: 'yellow',
      strokeWidth: 4,
      width: 200,
      height: 150,
    });
    this.fabricCanvas.add(rect);
    this.fabricCanvas.setActiveObject(rect);
    this.fabricCanvas.requestRenderAll();
    this.saveState(); // <-- add this
  }

  applyChanges() {
    if (!this.fabricCanvas) return;

    const dataURL = this.fabricCanvas.toDataURL({
      format: 'png',
      quality: 1,
      multiplier: 1,
    });

    fetch(dataURL)
      .then(res => res.blob())
      .then(blob => {
        if (this.videoUrl) {
          URL.revokeObjectURL(this.videoUrl);
        }
        this.recordedBlob = blob;
        this.videoUrl = URL.createObjectURL(blob);
        this.closeCropperModal();
        this.cdr.detectChanges();
      });
  }
  // --- End of Cropper & Fabric.js Functionality ---

  // --- Attachment functionality (remains the same) ---
  onFileSelected(event: any) {
    const files: FileList = event.target.files;
    this.handleFiles(files);
  }

  handleFiles(files: FileList) {
    Array.from(files).forEach(file => {
      const reader = new FileReader();
      reader.onload = () => {
        const time = new Date().toLocaleString();
        this.attachments.push({
          file,
          url: reader.result as string,
          name: file.name,
          time
        });
      };
      reader.readAsDataURL(file);
    });
  }

  openFileDialog() {
    this.fileInput.nativeElement.click();
  }

  handlePaste(event: ClipboardEvent) {
    const items = event.clipboardData?.items;
    if (!items) return;

    for (const item of items) {
      if (item.type.indexOf('image') === 0) {
        const file = item.getAsFile();
        if (file) {
          const renamedFile = new File([file], `pasted-${Date.now()}.png`, { type: file.type });
          const dataTransfer = new DataTransfer();
          dataTransfer.items.add(renamedFile);
          this.handleFiles(dataTransfer.files);
        }
      }
    }
  }
}