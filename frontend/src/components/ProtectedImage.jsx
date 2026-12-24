import { useEffect, useState } from 'react';
import apiClient from '../api/client.js';

function isSafeImageUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return false;
  }
  return trimmed.startsWith('/') || /^https?:\/\//i.test(trimmed);
}

function extractProtectedUploadPath(url) {
  if (typeof url !== 'string' || !url.trim()) return null;
  const match =
    /^(?:https?:\/\/[^/?#]+)?\/api\/v1\/uploads\/issues\/([a-zA-Z0-9-]+\.(?:jpg|jpeg|png|webp|gif))$/i.exec(
      url.trim()
    );
  return match ? `/uploads/issues/${match[1]}` : null;
}

export default function ProtectedImage({
  src,
  alt = 'Complaint attachment',
  className = '',
  loadingClassName = 'h-24 w-36 animate-pulse rounded-xl bg-[#2E3C52]/55',
  fallback = null,
}) {
  const safe = isSafeImageUrl(src);
  const protectedPath = safe ? extractProtectedUploadPath(src) : null;
  const [state, setState] = useState({ src: '', blobUrl: '', failed: false });

  useEffect(() => {
    if (!protectedPath || !src) {
      return undefined;
    }

    let active = true;
    let createdUrl = '';

    apiClient
      .get(protectedPath, { responseType: 'blob' })
      .then((res) => {
        const objectUrl = URL.createObjectURL(res.data);
        if (!active) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        createdUrl = objectUrl;
        setState({ src, blobUrl: objectUrl, failed: false });
      })
      .catch(() => {
        if (active) {
          setState({ src, blobUrl: '', failed: true });
        }
      });

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [src, protectedPath]);

  if (!safe) {
    return fallback;
  }

  const isCurrentSrc = state.src === src;

  if (!protectedPath) {
    if (isCurrentSrc && state.failed) {
      return fallback;
    }
    return (
      <img
        src={src}
        alt={alt}
        className={className}
        onError={() => setState({ src, blobUrl: '', failed: true })}
      />
    );
  }

  if (!isCurrentSrc) {
    return <div className={loadingClassName} aria-label="Loading image" />;
  }

  if (state.failed || !state.blobUrl) {
    return fallback;
  }

  return (
    <img
      src={state.blobUrl}
      alt={alt}
      className={className}
      onError={() => setState({ src, blobUrl: '', failed: true })}
    />
  );
}
