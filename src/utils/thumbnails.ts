export async function probeBlobMetadata(
  blob: Blob,
): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;

    const timer = window.setTimeout(() => {
      cleanup();
      resolve({ duration: 0, width: 0, height: 0 });
    }, 4000);

    const cleanup = () => {
      window.clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    };

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const width = video.videoWidth || 0;
      const height = video.videoHeight || 0;
      cleanup();
      resolve({ duration, width, height });
    };

    video.onerror = () => {
      cleanup();
      resolve({ duration: 0, width: 0, height: 0 });
    };

    video.src = url;
  });
}

export async function generateVideoThumbnail(blob: Blob): Promise<string | undefined> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;

    let finished = false;
    const timer = window.setTimeout(() => {
      if (!finished) {
        finished = true;
        cleanup();
        resolve(undefined);
      }
    }, 5000);

    const cleanup = () => {
      window.clearTimeout(timer);
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    };

    const captureFrame = () => {
      if (finished) return;
      finished = true;
      try {
        const vw = video.videoWidth || 320;
        const vh = video.videoHeight || 180;
        const maxDim = 480;
        const scale = Math.min(1, maxDim / Math.max(vw, vh));
        const cw = Math.max(2, Math.round(vw * scale));
        const ch = Math.max(2, Math.round(vh * scale));

        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          cleanup();
          resolve(undefined);
          return;
        }
        ctx.drawImage(video, 0, 0, cw, ch);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
        cleanup();
        resolve(dataUrl);
      } catch {
        cleanup();
        resolve(undefined);
      }
    };

    video.onloadeddata = () => {
      const dur = Number.isFinite(video.duration) ? video.duration : 0;
      const targetTime = dur > 0.4 ? Math.min(1.0, dur * 0.2) : 0;
      if (targetTime > 0.05) {
        video.onseeked = captureFrame;
        try {
          video.currentTime = targetTime;
        } catch {
          captureFrame();
        }
      } else {
        captureFrame();
      }
    };

    video.onerror = () => {
      if (!finished) {
        finished = true;
        cleanup();
        resolve(undefined);
      }
    };

    video.src = url;
  });
}
