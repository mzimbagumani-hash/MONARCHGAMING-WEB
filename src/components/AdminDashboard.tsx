import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Eye,
  EyeOff,
  FileText,
  ImagePlus,
  LayoutDashboard,
  Lock,
  LogOut,
  Plus,
  Save,
  Share2,
  ShieldCheck,
  Trophy,
  UserCheck,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  sanitizeExternalUrl,
  type FeaturedGame,
  type MediaType,
  type SiteConfig,
} from '../data/gamingData';
import {
  ADMIN_EMAIL,
  claimLocalAdminAccess,
  deleteBlobFromIndexedDb,
  getLocalAdminAuthStatus,
  loginLocalAdmin,
  normalizeSiteConfig,
  saveSiteConfig,
  storeBrowserMedia,
} from '../data/localStore';
import {
  fetchSiteConfigFromSupabase,
  saveSiteConfigToSupabase,
  uploadMediaToSupabaseStorage,
} from '../data/supabaseClient';
import { auth, googleAuthProvider } from '../lib/firebase';
import {
  GameThumbnailArt,
  MonarchCrownLogo,
  SocialGlyph,
  useResolvedMediaUrl,
} from './GameArtwork';

async function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

type BottomTab = 'about' | 'social' | 'stats';

interface AdminDashboardProps {
  config: SiteConfig;
  onConfigUpdated: (nextConfig: SiteConfig) => void;
  onExit: () => void;
}

const ALLOWED_IMAGE_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
];

const ALLOWED_VIDEO_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
];

const MediaStripThumb: React.FC<{
  mediaUrl: string;
  mediaType: MediaType;
  title: string;
  isPrimary: boolean;
  onSelect: () => void;
  onRemove: () => void;
}> = ({ mediaUrl, mediaType, title, isPrimary, onSelect, onRemove }) => {
  const resolvedUrl = useResolvedMediaUrl(mediaUrl);

  return (
    <div
      className={`relative group w-16 h-10 rounded-lg overflow-hidden shrink-0 border bg-black/60 transition-all ${
        isPrimary
          ? 'border-[#F4C867] ring-1 ring-[#F4C867]/60'
          : 'border-white/15 hover:border-white/40'
      }`}
    >
      <button
        type="button"
        onClick={onSelect}
        title={`Set as main card ${mediaType === 'video' ? 'video' : 'photo'}`}
        className="w-full h-full block relative cursor-pointer"
      >
        {resolvedUrl ? (
          mediaType === 'video' ? (
            <>
              <video
                src={resolvedUrl}
                muted
                playsInline
                className="w-full h-full object-cover opacity-85"
              />
              <span className="absolute bottom-0.5 left-0.5 px-1 rounded bg-black/75 text-[9px] font-bold text-[#F4C867]">
                VID
              </span>
            </>
          ) : (
            <img
              src={resolvedUrl}
              alt={`${title} upload`}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          )
        ) : (
          <span className="w-full h-full flex items-center justify-center text-[9px] text-slate-400">
            ...
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${mediaType === 'video' ? 'video' : 'photo'} from ${title}`}
        className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/75 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
      >
        <X className="w-2.5 h-2.5" />
      </button>
    </div>
  );
};

function getGamePhotos(game: FeaturedGame): string[] {
  if (Array.isArray(game.photos) && game.photos.length > 0) {
    return game.photos;
  }
  if (game.mediaUrl && game.mediaType !== 'video') {
    return [game.mediaUrl];
  }
  return [];
}

function getGameVideos(game: FeaturedGame): string[] {
  if (Array.isArray(game.videos) && game.videos.length > 0) {
    return game.videos;
  }
  if (game.mediaUrl && game.mediaType === 'video') {
    return [game.mediaUrl];
  }
  return [];
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  config,
  onConfigUpdated,
  onExit,
}) => {
  const initialAuth = getLocalAdminAuthStatus();
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [authMode, setAuthMode] = useState<'firebase' | 'local'>('firebase');
  const [firebaseIdToken, setFirebaseIdToken] = useState<string | null>(null);
  const [googleSigningIn, setGoogleSigningIn] = useState<boolean>(false);
  const [showLocalFallback, setShowLocalFallback] = useState<boolean>(false);
  const [adminEmail, setAdminEmail] = useState<string>(initialAuth.configuredEmail);
  const [needsSetup, setNeedsSetup] = useState<boolean>(initialAuth.needsSetup);

  const [emailInput, setEmailInput] = useState<string>(initialAuth.configuredEmail);
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  const [bottomTab, setBottomTab] = useState<BottomTab>('about');
  const [draft, setDraft] = useState<SiteConfig>(() => structuredClone(config));
  const [cardsDirty, setCardsDirty] = useState(false);
  const [aboutDirty, setAboutDirty] = useState(false);
  const [socialDirty, setSocialDirty] = useState(false);
  const [statsDirty, setStatsDirty] = useState(false);
  const [savingSection, setSavingSection] = useState<string | null>(null);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    const status = getLocalAdminAuthStatus();
    setNeedsSetup(status.needsSetup);
    setEmailInput(status.configuredEmail);

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) return;
      try {
        const token = await user.getIdToken();
        const res = await fetch('/api/admin/me', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = (await res.json()) as { email?: string };
          setFirebaseIdToken(token);
          setAuthMode('firebase');
          setIsAuthenticated(true);
          setAdminEmail(data.email || user.email || ADMIN_EMAIL);
        }
      } catch {
        // Ignore silent check errors; user can sign in interactively
      }
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!cardsDirty && !aboutDirty && !socialDirty && !statsDirty) {
      setDraft(structuredClone(config));
    }
  }, [config, cardsDirty, aboutDirty, socialDirty, statsDirty]);

  const showStatus = (type: 'success' | 'error', text: string) => {
    setStatusBanner({ type, text });
    window.setTimeout(() => {
      setStatusBanner((prev) => (prev?.text === text ? null : prev));
    }, 4000);
  };

  const getFreshFirebaseToken = async (): Promise<string | null> => {
    if (auth.currentUser) {
      const fresh = await auth.currentUser.getIdToken();
      setFirebaseIdToken(fresh);
      return fresh;
    }
    return firebaseIdToken;
  };

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setGoogleSigningIn(true);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const token = await cred.user.getIdToken();

      const res = await fetch('/api/admin/me', {
        headers: { Authorization: `Bearer ${token}` },
      });

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setShowLocalFallback(true);
        setAuthError(
          'Backend API is not active on this host. Use the local/static admin sign-in below.'
        );
        return;
      }

      if (res.status === 403) {
        const body = (await res.json()) as { error?: string };
        await signOut(auth);
        setAuthError(
          body.error || 'This Google account is not authorized for admin access.'
        );
        return;
      }

      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        setAuthError(body.error || 'Unable to verify Google sign-in.');
        return;
      }

      const meData = (await res.json()) as { email?: string };
      setFirebaseIdToken(token);
      setAuthMode('firebase');
      setIsAuthenticated(true);
      setAdminEmail(meData.email || cred.user.email || ADMIN_EMAIL);

      const configRes = await fetch('/api/config');
      if (configRes.ok) {
        const remote = (await configRes.json()) as Partial<SiteConfig>;
        const normalized = normalizeSiteConfig(remote);
        setDraft(structuredClone(normalized));
        saveSiteConfig(normalized);
        onConfigUpdated(normalized);
      }
    } catch (err) {
      const message =
        err instanceof Error && err.message.includes('popup-closed-by-user')
          ? 'Google sign-in popup was closed before completing.'
          : 'Google sign-in failed. Please try again.';
      setAuthError(message);
    } finally {
      setGoogleSigningIn(false);
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    if (needsSetup && passwordInput !== confirmPasswordInput) {
      setAuthError('Passwords do not match.');
      return;
    }

    setAuthSubmitting(true);
    try {
      const result = needsSetup
        ? await claimLocalAdminAccess(emailInput, passwordInput)
        : await loginLocalAdmin(emailInput, passwordInput);

      if (!result.ok) {
        setAuthError(result.error);
        return;
      }

      setAuthMode('local');
      setIsAuthenticated(true);
      setAdminEmail(result.email);
      setNeedsSetup(false);
      setPasswordInput('');
      setConfirmPasswordInput('');

      fetchSiteConfigFromSupabase().then((remoteConfig) => {
        if (remoteConfig) {
          setDraft(structuredClone(remoteConfig));
          onConfigUpdated(remoteConfig);
        }
      });
    } catch {
      setAuthError('Unable to verify admin credentials in browser storage.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const persistConfig = async (
    nextConfig: SiteConfig,
    section: 'cards' | 'about' | 'social' | 'stats' | 'all',
    successMessage: string
  ): Promise<boolean> => {
    if (!isAuthenticated) return false;
    setSavingSection(section);
    try {
      if (authMode === 'firebase') {
        const token = await getFreshFirebaseToken();
        if (!token) {
          setIsAuthenticated(false);
          setAuthError('Session expired. Please sign in again with Google.');
          return false;
        }

        const res = await fetch('/api/admin/config', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(nextConfig),
        });

        const data = (await res.json()) as SiteConfig & { error?: string };
        if (!res.ok) {
          if (res.status === 401) {
            setIsAuthenticated(false);
            setFirebaseIdToken(null);
            setAuthError('Session expired. Please sign in again.');
          } else {
            showStatus('error', data.error || 'Failed to save changes.');
          }
          return false;
        }

        const saved = saveSiteConfig(data);
        setDraft(structuredClone(saved));
        onConfigUpdated(saved);
        if (section === 'cards' || section === 'all') setCardsDirty(false);
        if (section === 'about' || section === 'all') setAboutDirty(false);
        if (section === 'social' || section === 'all') setSocialDirty(false);
        if (section === 'stats' || section === 'all') setStatsDirty(false);
        showStatus('success', `${successMessage} Saved live to Cloud SQL.`);
        return true;
      }

      const saved = saveSiteConfig(nextConfig);
      setDraft(structuredClone(saved));
      onConfigUpdated(saved);
      if (section === 'cards' || section === 'all') setCardsDirty(false);
      if (section === 'about' || section === 'all') setAboutDirty(false);
      if (section === 'social' || section === 'all') setSocialDirty(false);
      if (section === 'stats' || section === 'all') setStatsDirty(false);

      const remote = await saveSiteConfigToSupabase(saved);
      if (remote.synced) {
        showStatus('success', `${successMessage} Synced live for all visitors.`);
      } else {
        showStatus(
          'success',
          `${successMessage} Saved locally (${remote.error || 'Supabase sync pending'}).`
        );
      }
      return true;
    } catch {
      showStatus('error', 'Unable to save configuration.');
      return false;
    } finally {
      setSavingSection(null);
    }
  };

  const handleBatchUpload = async (
    files: FileList | null,
    gameIndex: number,
    kind: MediaType
  ) => {
    if (!files || files.length === 0 || !isAuthenticated) return;

    const allowedList = kind === 'image' ? ALLOWED_IMAGE_TYPES : ALLOWED_VIDEO_TYPES;
    const validFiles = Array.from(files).filter((file) => {
      if (!allowedList.includes(file.type.toLowerCase())) {
        showStatus(
          'error',
          kind === 'image'
            ? `Skipped "${file.name}". Allowed photo formats: JPG, PNG, WEBP, GIF.`
            : `Skipped "${file.name}". Allowed video formats: MP4, WEBM, MOV.`
        );
        return false;
      }
      if (file.size > 30 * 1024 * 1024) {
        showStatus('error', `Skipped "${file.name}" (exceeds 30 MB limit).`);
        return false;
      }
      return true;
    });

    if (validFiles.length === 0) return;

    const uploadKey = `${kind}-${gameIndex}`;
    setUploadingKey(uploadKey);

    try {
      const uploadedUrls: string[] = [];

      for (const file of validFiles) {
        if (authMode === 'firebase') {
          const token = await getFreshFirebaseToken();
          if (!token) {
            setIsAuthenticated(false);
            return;
          }
          const dataBase64 = await readFileAsBase64(file);
          const res = await fetch('/api/admin/upload', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              mimeType: file.type,
              dataBase64,
            }),
          });
          const data = (await res.json()) as { mediaUrl?: string; error?: string };
          if (!res.ok || !data.mediaUrl) {
            showStatus('error', data.error || `Failed to upload ${file.name}.`);
            continue;
          }
          uploadedUrls.push(data.mediaUrl);
        } else {
          const remoteUrl = await uploadMediaToSupabaseStorage(file);
          const storedUrl = remoteUrl || (await storeBrowserMedia(file, kind));
          if (storedUrl) {
            uploadedUrls.push(storedUrl);
          }
        }
      }

      if (uploadedUrls.length === 0) return;

      const nextDraft = structuredClone(draft);
      const targetGame = nextDraft.featuredGames[gameIndex];
      if (!targetGame) return;

      const currentPhotos = getGamePhotos(targetGame);
      const currentVideos = getGameVideos(targetGame);

      if (kind === 'image') {
        targetGame.photos = [...currentPhotos, ...uploadedUrls].slice(0, 20);
        targetGame.videos = currentVideos;
      } else {
        targetGame.photos = currentPhotos;
        targetGame.videos = [...currentVideos, ...uploadedUrls].slice(0, 10);
      }

      targetGame.mediaUrl = uploadedUrls[0];
      targetGame.mediaType = kind;

      await persistConfig(
        nextDraft,
        'cards',
        `${uploadedUrls.length} ${kind === 'image' ? 'photo' : 'video'}${uploadedUrls.length > 1 ? 's' : ''} saved & published to ${targetGame.title}.`
      );
    } catch {
      showStatus('error', 'Failed to upload selected media.');
    } finally {
      setUploadingKey(null);
    }
  };

  const handleSetPrimaryMedia = async (
    gameIndex: number,
    mediaUrl: string,
    mediaType: MediaType
  ) => {
    const nextDraft = structuredClone(draft);
    const target = nextDraft.featuredGames[gameIndex];
    if (!target) return;
    target.mediaUrl = mediaUrl;
    target.mediaType = mediaType;
    await persistConfig(
      nextDraft,
      'cards',
      `Updated featured ${mediaType} on ${target.title}.`
    );
  };

  const handleRemoveMediaItem = async (
    gameIndex: number,
    mediaUrl: string,
    mediaType: MediaType
  ) => {
    const nextDraft = structuredClone(draft);
    const target = nextDraft.featuredGames[gameIndex];
    if (!target) return;

    const nextPhotos = getGamePhotos(target).filter(
      (url) => !(mediaType === 'image' && url === mediaUrl)
    );
    const nextVideos = getGameVideos(target).filter(
      (url) => !(mediaType === 'video' && url === mediaUrl)
    );

    target.photos = nextPhotos;
    target.videos = nextVideos;

    if (target.mediaUrl === mediaUrl) {
      if (nextVideos[0]) {
        target.mediaUrl = nextVideos[0];
        target.mediaType = 'video';
      } else if (nextPhotos[0]) {
        target.mediaUrl = nextPhotos[0];
        target.mediaType = 'image';
      } else {
        target.mediaUrl = undefined;
        target.mediaType = undefined;
      }
    }

    const ok = await persistConfig(
      nextDraft,
      'cards',
      `Removed ${mediaType} from ${target.title}.`
    );
    if (ok) {
      await deleteBlobFromIndexedDb(mediaUrl);
    }
  };

  const handleToggleCardStatus = async (gameIndex: number) => {
    const nextDraft = structuredClone(draft);
    const target = nextDraft.featuredGames[gameIndex];
    if (!target) return;
    target.status = target.status === 'pending' ? 'active' : 'pending';
    await persistConfig(
      nextDraft,
      'cards',
      `${target.title} marked as ${target.status === 'active' ? 'Active' : 'Pending'}.`
    );
  };

  const handleSaveSocialLinks = async () => {
    for (const link of draft.socialLinks) {
      const trimmed = link.url.trim();
      if (trimmed && !sanitizeExternalUrl(trimmed)) {
        showStatus(
          'error',
          `${link.label} URL must start with https:// or http://`
        );
        return;
      }
    }
    await persistConfig(draft, 'social', 'Social links saved and published.');
  };

  const scrollToSection = (id: string, tab?: BottomTab) => {
    if (tab) {
      setBottomTab(tab);
    }
    window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 30);
  };

  // Auth Gate Screen
  if (!isAuthenticated) {
    return (
      <div className="min-h-screen w-full bg-[#090B15] text-white cosmic-particles flex flex-col">
        <header className="h-16 px-4 sm:px-6 border-b border-white/[0.08] bg-[#0D101D]/90 backdrop-blur-md flex items-center justify-between">
          <button
            type="button"
            onClick={onExit}
            className="min-h-[40px] px-3 rounded-xl border border-white/15 text-xs sm:text-sm font-semibold text-slate-200 hover:bg-white/5 flex items-center gap-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Main App</span>
          </button>
          <div className="flex items-center gap-2.5">
            <MonarchCrownLogo className="w-8 h-8" />
            <span className="font-display font-extrabold text-lg monarch-gold-text tracking-wide">
              MONARCH ADMIN
            </span>
          </div>
          <div className="w-24 hidden sm:block" />
        </header>

        <main className="flex-1 flex items-center justify-center p-4">
          <div className="w-full max-w-md monarch-card-border rounded-2xl shadow-2xl">
            <div className="monarch-card-inner rounded-[15px] p-6 sm:p-7">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-11 h-11 rounded-xl bg-[#241640] border border-[#F4C867]/60 flex items-center justify-center text-[#F4C867]">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-xl font-extrabold text-white">
                    {needsSetup
                      ? 'Activate Admin Access'
                      : 'Admin Dashboard Sign In'}
                  </h1>
                  <p className="text-xs text-[#B794F4]">
                    {needsSetup
                      ? 'First-time setup for Monarch Gaming Console'
                      : 'Sign in to manage profile cards, about & social links'}
                  </p>
                </div>
              </div>

              <div className="space-y-4">
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={googleSigningIn}
                  className="w-full min-h-[46px] rounded-xl bg-gradient-to-b from-[#FCE18D] to-[#DC9A2E] text-[#171122] font-extrabold text-sm flex items-center justify-center gap-2.5 hover:brightness-105 disabled:opacity-60 cursor-pointer shadow-[0_6px_20px_rgba(244,200,103,0.22)]"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {googleSigningIn ? 'Signing in...' : 'Sign in with Google'}
                  </span>
                </button>

                {authError && !showLocalFallback && (
                  <div className="rounded-xl bg-red-500/15 border border-red-400/40 px-3.5 py-2.5 text-xs font-semibold text-red-200">
                    {authError}
                  </div>
                )}

                <div className="pt-2 border-t border-white/10 text-center">
                  <button
                    type="button"
                    onClick={() => setShowLocalFallback((v) => !v)}
                    className="text-xs font-semibold text-[#B794F4] hover:text-white cursor-pointer"
                  >
                    {showLocalFallback
                      ? 'Hide email & password sign-in'
                      : 'Or sign in with admin email & password (static mode)'}
                  </button>
                </div>

                {showLocalFallback && (
                  <form onSubmit={handleAuthSubmit} className="space-y-4 pt-2">
                    {needsSetup && (
                      <div className="rounded-xl bg-[#1D1333] border border-[#8B5CF6]/50 p-3 text-xs text-slate-200 leading-relaxed">
                        Enter your admin password for{' '}
                        <strong className="text-[#F6C866]">{ADMIN_EMAIL}</strong> to lock and initialize static mode in this browser.
                      </div>
                    )}

                    <div>
                      <label
                        htmlFor="admin-email"
                        className="block text-xs font-semibold text-slate-300 mb-1.5"
                      >
                        Admin Email
                      </label>
                      <input
                        id="admin-email"
                        type="email"
                        value={emailInput}
                        onChange={(e) => setEmailInput(e.target.value)}
                        placeholder={ADMIN_EMAIL}
                        required
                        className="w-full min-h-[44px] rounded-xl bg-[#090611] border border-[#4B3470] px-3.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#F4C867]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="admin-password"
                        className="block text-xs font-semibold text-slate-300 mb-1.5"
                      >
                        Password
                      </label>
                      <div className="relative">
                        <input
                          id="admin-password"
                          type={showPassword ? 'text' : 'password'}
                          value={passwordInput}
                          onChange={(e) => setPasswordInput(e.target.value)}
                          placeholder={
                            needsSetup
                              ? 'Choose admin password (min 8 chars)'
                              : 'Enter admin password'
                          }
                          required
                          minLength={needsSetup ? 8 : 1}
                          className="w-full min-h-[44px] rounded-xl bg-[#090611] border border-[#4B3470] pl-3.5 pr-11 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#F4C867]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                        >
                          {showPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    {needsSetup && (
                      <div>
                        <label
                          htmlFor="admin-confirm-password"
                          className="block text-xs font-semibold text-slate-300 mb-1.5"
                        >
                          Confirm Password
                        </label>
                        <input
                          id="admin-confirm-password"
                          type={showPassword ? 'text' : 'password'}
                          value={confirmPasswordInput}
                          onChange={(e) => setConfirmPasswordInput(e.target.value)}
                          placeholder="Re-enter admin password"
                          required
                          minLength={8}
                          className="w-full min-h-[44px] rounded-xl bg-[#090611] border border-[#4B3470] px-3.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-[#F4C867]"
                        />
                      </div>
                    )}

                    {authError && (
                      <div className="rounded-xl bg-red-500/15 border border-red-400/40 px-3.5 py-2.5 text-xs font-semibold text-red-200">
                        {authError}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={authSubmitting}
                      className="w-full min-h-[44px] rounded-xl bg-[#1D1530] border border-[#7C4DFF]/70 text-white font-bold text-sm flex items-center justify-center gap-2 hover:bg-[#271C42] disabled:opacity-60 cursor-pointer"
                    >
                      <Lock className="w-4 h-4 text-[#F4C867]" />
                      <span>
                        {authSubmitting
                          ? 'Verifying...'
                          : needsSetup
                            ? 'Claim & Open Admin Dashboard'
                            : 'Sign In with Email'}
                      </span>
                    </button>
                  </form>
                )}
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full bg-[#090B15] text-white flex flex-col">
      {/* Top Admin Bar */}
      <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 bg-[#0F1221]/95 backdrop-blur-md border-b border-white/[0.08] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <MonarchCrownLogo className="w-9 h-9 shrink-0 shadow-[0_0_16px_rgba(244,200,103,0.28)]" />
          <div className="min-w-0">
            <p className="font-bold text-base sm:text-lg text-white leading-tight truncate">
              Monarch Gaming
            </p>
            <p className="text-[11px] font-semibold text-[#F4C867] leading-tight truncate">
              Admin Dashboard
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onExit}
            className="min-h-[38px] px-3 rounded-xl border border-white/15 bg-[#161A2E] text-xs font-semibold text-slate-200 hover:bg-[#1E233D] flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">View Live App</span>
            <span className="sm:hidden">App</span>
          </button>

          <div className="hidden md:flex items-center gap-2.5 pl-2 border-l border-white/10">
            <MonarchCrownLogo className="w-8 h-8" />
            <div className="text-left leading-tight">
              <p className="text-xs font-bold text-white truncate max-w-[160px]">
                {adminEmail}
              </p>
              <p className="text-[11px] text-slate-400">Administrator</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              if (authMode === 'firebase') {
                signOut(auth).catch(() => {});
              }
              setFirebaseIdToken(null);
              setIsAuthenticated(false);
            }}
            title="Sign Out"
            aria-label="Sign out of Admin Dashboard"
            className="min-h-[38px] px-3 rounded-xl border border-white/15 bg-[#161A2E] text-xs font-semibold text-slate-300 hover:text-white hover:bg-[#1E233D] flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </header>

      {/* Feedback Banner */}
      {statusBanner && (
        <div
          role="status"
          className={`px-4 py-2.5 text-xs sm:text-sm font-semibold text-center border-b ${
            statusBanner.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-200'
              : 'bg-red-500/15 border-red-500/30 text-red-200'
          }`}
        >
          {statusBanner.text}
        </div>
      )}

      {/* Body Layout: Sidebar + Main Workspace */}
      <div className="flex-1 flex flex-col md:flex-row w-full max-w-[1440px] mx-auto">
        <aside className="md:w-56 shrink-0 border-b md:border-b-0 md:border-r border-white/[0.07] bg-[#0D101D] p-3 md:p-4 flex flex-col justify-between gap-4">
          <nav className="flex md:flex-col gap-1.5 overflow-x-auto md:overflow-visible pb-1 md:pb-0">
            <button
              type="button"
              onClick={() => scrollToSection('admin-profiles')}
              className="min-h-[42px] px-3.5 rounded-xl bg-gradient-to-r from-[#FCE18D] to-[#DC9A2E] text-[#171122] text-xs sm:text-sm font-extrabold flex items-center gap-2.5 whitespace-nowrap shrink-0 shadow-[0_4px_16px_rgba(244,200,103,0.22)] cursor-pointer"
            >
              <LayoutDashboard className="w-4 h-4 shrink-0" />
              <span>Dashboard</span>
            </button>

            <button
              type="button"
              onClick={() => scrollToSection('admin-profiles')}
              className="min-h-[40px] px-3.5 rounded-xl text-xs sm:text-sm font-semibold text-slate-300 hover:text-white hover:bg-white/[0.05] flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserCheck className="w-4 h-4 text-[#A78BFA] shrink-0" />
              <span>Profile Cards</span>
            </button>

            <button
              type="button"
              onClick={() => scrollToSection('admin-bottom-panel', 'about')}
              className={`min-h-[40px] px-3.5 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer ${
                bottomTab === 'about'
                  ? 'bg-white/[0.06] text-white'
                  : 'text-slate-300 hover:text-white hover:bg-white/[0.05]'
              }`}
            >
              <FileText className="w-4 h-4 text-[#F4C867] shrink-0" />
              <span>Write About</span>
            </button>

            <button
              type="button"
              onClick={() => scrollToSection('admin-bottom-panel', 'social')}
              className={`min-h-[40px] px-3.5 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer ${
                bottomTab === 'social'
                  ? 'bg-white/[0.06] text-white'
                  : 'text-slate-300 hover:text-white hover:bg-white/[0.05]'
              }`}
            >
              <Share2 className="w-4 h-4 text-[#A78BFA] shrink-0" />
              <span>Social Links</span>
            </button>

            <button
              type="button"
              onClick={() => scrollToSection('admin-bottom-panel', 'stats')}
              className={`min-h-[40px] px-3.5 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer ${
                bottomTab === 'stats'
                  ? 'bg-white/[0.06] text-white'
                  : 'text-slate-300 hover:text-white hover:bg-white/[0.05]'
              }`}
            >
              <BarChart3 className="w-4 h-4 text-[#F4C867] shrink-0" />
              <span>Platform Stats</span>
            </button>
          </nav>

          <div className="hidden md:flex flex-col gap-2 pt-4 border-t border-white/[0.07]">
            <button
              type="button"
              onClick={onExit}
              className="min-h-[40px] px-3 rounded-xl border border-white/10 text-xs font-semibold text-slate-300 hover:text-white hover:bg-white/[0.05] flex items-center gap-2 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>View Live App</span>
            </button>
          </div>
        </aside>

        {/* Main Workspace */}
        <main className="flex-1 p-4 sm:p-6 lg:p-7 space-y-6">
          {/* Page Header */}
          <div
            id="admin-profiles"
            className="flex flex-wrap items-start justify-between gap-3 scroll-mt-20"
          >
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
                Profile Cards — Content & Socials
              </h1>
              <p className="text-xs sm:text-sm text-slate-300/85 mt-0.5">
                Manage four profile cards: upload videos & photos, write about, and add social links
              </p>
            </div>

            {cardsDirty && (
              <button
                type="button"
                onClick={() =>
                  persistConfig(draft, 'cards', 'Profile card edits saved live.')
                }
                disabled={savingSection === 'cards'}
                className="min-h-[40px] px-4 rounded-xl bg-gradient-to-b from-[#FCE18D] to-[#DC9A2E] text-[#171122] font-extrabold text-xs flex items-center gap-1.5 shadow-[0_4px_18px_rgba(244,200,103,0.3)] hover:brightness-105 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {savingSection === 'cards' ? 'Saving...' : 'Save Card Edits'}
                </span>
              </button>
            )}
          </div>

          {/* 2x2 Grid of 4 Profile Cards */}
          <section
            aria-label="Profile cards manager"
            className="grid grid-cols-1 lg:grid-cols-2 gap-4"
          >
            {draft.featuredGames.map((card, idx) => {
              const photos = getGamePhotos(card);
              const videos = getGameVideos(card);
              const isUploadingPhoto = uploadingKey === `image-${idx}`;
              const isUploadingVideo = uploadingKey === `video-${idx}`;
              const isPending = card.status === 'pending';

              return (
                <div
                  key={card.id}
                  className="rounded-2xl bg-[#131626] border border-[#2C314D] p-4 sm:p-5 flex flex-col gap-3.5 shadow-[0_12px_30px_rgba(0,0,0,0.3)]"
                >
                  {/* Card Top Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <div className="relative w-16 h-16 rounded-full overflow-hidden shrink-0 bg-[#1B1F36] border-2 border-[#F4C867]/60">
                        <GameThumbnailArt
                          gameId={card.id}
                          title={card.title}
                          mediaUrl={card.mediaUrl}
                          mediaType={card.mediaType}
                          compact
                        />
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        <input
                          type="text"
                          value={card.title}
                          aria-label={`Profile card ${idx + 1} title`}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDraft((prev) => {
                              const next = structuredClone(prev);
                              next.featuredGames[idx].title = val;
                              return next;
                            });
                            setCardsDirty(true);
                          }}
                          className="w-full bg-transparent border-b border-transparent hover:border-white/15 focus:border-[#F4C867] focus:outline-none text-base sm:text-lg font-extrabold text-white tracking-tight py-0.5"
                        />

                        <div className="flex items-center gap-1.5 text-xs text-slate-300">
                          <input
                            type="text"
                            value={card.genre}
                            aria-label={`Profile card ${idx + 1} category`}
                            onChange={(e) => {
                              const val = e.target.value;
                              setDraft((prev) => {
                                const next = structuredClone(prev);
                                next.featuredGames[idx].genre = val;
                                return next;
                              });
                              setCardsDirty(true);
                            }}
                            className="w-24 sm:w-28 bg-[#0D101D] border border-[#2C314D] focus:border-[#8B5CF6] focus:outline-none rounded-md px-2 py-0.5 text-xs font-medium text-[#C4B5FD]"
                          />
                          <span className="text-slate-500">•</span>
                          <input
                            type="text"
                            value={card.mode}
                            aria-label={`Profile card ${idx + 1} mode`}
                            onChange={(e) => {
                              const val = e.target.value;
                              setDraft((prev) => {
                                const next = structuredClone(prev);
                                next.featuredGames[idx].mode = val;
                                return next;
                              });
                              setCardsDirty(true);
                            }}
                            className="w-24 sm:w-28 bg-[#0D101D] border border-[#2C314D] focus:border-[#8B5CF6] focus:outline-none rounded-md px-2 py-0.5 text-xs font-medium text-slate-200"
                          />
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleToggleCardStatus(idx)}
                      title="Click to toggle Active / Pending status"
                      className={`px-3 py-1 rounded-full text-[11px] font-extrabold shrink-0 transition-colors cursor-pointer ${
                        isPending
                          ? 'bg-[#FDE047] text-[#1C1917]'
                          : 'bg-[#6EE7B7] text-[#064E3B]'
                      }`}
                    >
                      {isPending ? 'Pending' : 'Active'}
                    </button>
                  </div>

                  {/* Dual Upload Buttons */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="min-h-[42px] px-3 rounded-xl bg-[#16192C] border border-[#7C4DFF]/75 hover:bg-[#1E223B] text-xs sm:text-sm font-bold text-white flex items-center justify-center gap-2 cursor-pointer transition-colors">
                      <ImagePlus className="w-4 h-4 text-[#C4B5FD] shrink-0" />
                      <span className="truncate">
                        {isUploadingPhoto ? 'Uploading...' : 'Upload Photos'}
                      </span>
                      <input
                        type="file"
                        multiple
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        className="sr-only"
                        disabled={isUploadingPhoto}
                        onChange={(e) => {
                          handleBatchUpload(e.target.files, idx, 'image');
                          e.currentTarget.value = '';
                        }}
                      />
                    </label>

                    <label className="min-h-[42px] px-3 rounded-xl bg-[#16192C] border border-[#F4C867]/75 hover:bg-[#222030] text-xs sm:text-sm font-bold text-white flex items-center justify-center gap-2 cursor-pointer transition-colors">
                      <Video className="w-4 h-4 text-[#F4C867] shrink-0" />
                      <span className="truncate">
                        {isUploadingVideo ? 'Uploading...' : 'Upload Videos'}
                      </span>
                      <input
                        type="file"
                        multiple
                        accept="video/mp4,video/webm,video/quicktime"
                        className="sr-only"
                        disabled={isUploadingVideo}
                        onChange={(e) => {
                          handleBatchUpload(e.target.files, idx, 'video');
                          e.currentTarget.value = '';
                        }}
                      />
                    </label>
                  </div>

                  {/* Media Summary Counter */}
                  <p className="text-xs font-medium text-slate-300">
                    Media: <span className="text-white font-semibold">{photos.length}</span> photos •{' '}
                    <span className="text-white font-semibold">{videos.length}</span> videos
                  </p>

                  {/* Media Thumbnail Strip */}
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {photos.map((url) => (
                      <MediaStripThumb
                        key={url}
                        mediaUrl={url}
                        mediaType="image"
                        title={card.title}
                        isPrimary={card.mediaUrl === url && card.mediaType !== 'video'}
                        onSelect={() => handleSetPrimaryMedia(idx, url, 'image')}
                        onRemove={() => handleRemoveMediaItem(idx, url, 'image')}
                      />
                    ))}

                    {videos.map((url) => (
                      <MediaStripThumb
                        key={url}
                        mediaUrl={url}
                        mediaType="video"
                        title={card.title}
                        isPrimary={card.mediaUrl === url && card.mediaType === 'video'}
                        onSelect={() => handleSetPrimaryMedia(idx, url, 'video')}
                        onRemove={() => handleRemoveMediaItem(idx, url, 'video')}
                      />
                    ))}

                    <label className="h-10 px-2.5 rounded-lg border border-dashed border-[#3B4263] hover:border-[#F4C867]/70 text-[11px] font-semibold text-slate-300 hover:text-white flex items-center gap-1 shrink-0 cursor-pointer transition-colors">
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add more</span>
                      <input
                        type="file"
                        multiple
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        className="sr-only"
                        onChange={(e) => {
                          handleBatchUpload(e.target.files, idx, 'image');
                          e.currentTarget.value = '';
                        }}
                      />
                    </label>
                  </div>
                </div>
              );
            })}
          </section>

          {/* Bottom Tabbed Editor Panel: About / Social Links / Platform Stats */}
          <section
            id="admin-bottom-panel"
            className="rounded-2xl bg-[#131626] border border-[#2C314D] overflow-hidden shadow-[0_12px_30px_rgba(0,0,0,0.3)] scroll-mt-20"
          >
            <div className="flex border-b border-white/[0.08] bg-[#0F1221]">
              <button
                type="button"
                onClick={() => setBottomTab('about')}
                className={`flex-1 sm:flex-initial px-4 sm:px-6 py-3.5 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 border-b-2 transition-colors cursor-pointer ${
                  bottomTab === 'about'
                    ? 'border-[#F4C867] text-[#F4C867] bg-white/[0.03]'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                <FileText className="w-4 h-4 shrink-0" />
                <span>Write About</span>
              </button>

              <button
                type="button"
                onClick={() => setBottomTab('social')}
                className={`flex-1 sm:flex-initial px-4 sm:px-6 py-3.5 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 border-b-2 transition-colors cursor-pointer ${
                  bottomTab === 'social'
                    ? 'border-[#A78BFA] text-[#C4B5FD] bg-white/[0.03]'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                <Share2 className="w-4 h-4 shrink-0" />
                <span>Social Links</span>
              </button>

              <button
                type="button"
                onClick={() => setBottomTab('stats')}
                className={`flex-1 sm:flex-initial px-4 sm:px-6 py-3.5 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 border-b-2 transition-colors cursor-pointer ${
                  bottomTab === 'stats'
                    ? 'border-[#F4C867] text-[#F4C867] bg-white/[0.03]'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                <BarChart3 className="w-4 h-4 shrink-0" />
                <span>Platform Stats</span>
              </button>
            </div>

            <div className="p-4 sm:p-6">
              {bottomTab === 'about' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base sm:text-lg font-extrabold text-white">
                        About Section Copy
                      </h2>
                      <p className="text-xs text-slate-400">
                        Shown directly below the profile cards on the main site
                      </p>
                    </div>

                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setDraft((prev) => ({
                            ...prev,
                            about: { ...prev.about, enabled: !prev.about.enabled },
                          }));
                          setAboutDirty(true);
                        }}
                        className={`px-3 py-1.5 rounded-full text-xs font-extrabold cursor-pointer ${
                          draft.about.enabled
                            ? 'bg-[#6EE7B7] text-[#064E3B]'
                            : 'bg-slate-700 text-slate-200'
                        }`}
                      >
                        {draft.about.enabled ? 'Visible on Site' : 'Hidden'}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          persistConfig(draft, 'about', 'About section saved & published.')
                        }
                        disabled={savingSection === 'about'}
                        className="min-h-[38px] px-4 rounded-xl bg-gradient-to-b from-[#FCE18D] to-[#DC9A2E] text-[#171122] font-extrabold text-xs flex items-center gap-1.5 hover:brightness-105 disabled:opacity-60 cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>
                          {savingSection === 'about' ? 'Saving...' : 'Save About'}
                        </span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label
                        htmlFor="about-title"
                        className="block text-xs font-semibold text-slate-300 mb-1.5"
                      >
                        Section Heading
                      </label>
                      <input
                        id="about-title"
                        type="text"
                        maxLength={80}
                        value={draft.about.title}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDraft((prev) => ({
                            ...prev,
                            about: { ...prev.about, title: val },
                          }));
                          setAboutDirty(true);
                        }}
                        className="w-full min-h-[42px] rounded-xl bg-[#0D101D] border border-[#2C314D] focus:border-[#F4C867] focus:outline-none px-3.5 text-sm text-white"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="about-subtitle"
                        className="block text-xs font-semibold text-slate-300 mb-1.5"
                      >
                        Subtitle
                      </label>
                      <input
                        id="about-subtitle"
                        type="text"
                        maxLength={120}
                        value={draft.about.subtitle}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDraft((prev) => ({
                            ...prev,
                            about: { ...prev.about, subtitle: val },
                          }));
                          setAboutDirty(true);
                        }}
                        className="w-full min-h-[42px] rounded-xl bg-[#0D101D] border border-[#2C314D] focus:border-[#F4C867] focus:outline-none px-3.5 text-sm text-white"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="about-body"
                      className="block text-xs font-semibold text-slate-300 mb-1.5"
                    >
                      About Description
                    </label>
                    <textarea
                      id="about-body"
                      rows={5}
                      maxLength={3000}
                      value={draft.about.body}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDraft((prev) => ({
                          ...prev,
                          about: { ...prev.about, body: val },
                        }));
                        setAboutDirty(true);
                      }}
                      className="w-full rounded-xl bg-[#0D101D] border border-[#2C314D] focus:border-[#F4C867] focus:outline-none p-3.5 text-sm text-white leading-relaxed"
                    />
                  </div>
                </div>
              )}

              {bottomTab === 'social' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base sm:text-lg font-extrabold text-white">
                        Footer Social Links
                      </h2>
                      <p className="text-xs text-slate-400">
                        Configure social icons displayed in the public footer
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={handleSaveSocialLinks}
                      disabled={savingSection === 'social'}
                      className="min-h-[38px] px-4 rounded-xl bg-gradient-to-b from-[#FCE18D] to-[#DC9A2E] text-[#171122] font-extrabold text-xs flex items-center gap-1.5 hover:brightness-105 disabled:opacity-60 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>
                        {savingSection === 'social' ? 'Saving...' : 'Save Social Links'}
                      </span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {draft.socialLinks.map((social, idx) => (
                      <div
                        key={social.id}
                        className="rounded-xl bg-[#0D101D] border border-[#2C314D] p-3 flex items-center gap-3"
                      >
                        <div className="w-9 h-9 rounded-lg bg-gradient-to-b from-[#FCE192] to-[#DDA23E] text-[#181123] flex items-center justify-center shrink-0">
                          <SocialGlyph id={social.id} />
                        </div>

                        <div className="min-w-0 flex-1">
                          <label
                            htmlFor={`social-${social.id}`}
                            className="block text-[11px] font-bold text-slate-300 mb-1"
                          >
                            {social.label}
                          </label>
                          <input
                            id={`social-${social.id}`}
                            type="url"
                            value={social.url}
                            onChange={(e) => {
                              const val = e.target.value;
                              setDraft((prev) => {
                                const next = structuredClone(prev);
                                next.socialLinks[idx].url = val;
                                return next;
                              });
                              setSocialDirty(true);
                            }}
                            placeholder={`https://${social.id === 'x' ? 'x.com' : `${social.id}.com`}/...`}
                            className="w-full min-h-[36px] rounded-lg bg-[#161A2E] border border-[#353B5B] focus:border-[#A78BFA] focus:outline-none px-2.5 text-xs text-white placeholder:text-slate-500"
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setDraft((prev) => {
                              const next = structuredClone(prev);
                              next.socialLinks[idx].enabled = !next.socialLinks[idx].enabled;
                              return next;
                            });
                            setSocialDirty(true);
                          }}
                          className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold shrink-0 cursor-pointer ${
                            social.enabled
                              ? 'bg-[#6EE7B7] text-[#064E3B]'
                              : 'bg-slate-700 text-slate-300'
                          }`}
                        >
                          {social.enabled ? 'On' : 'Off'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {bottomTab === 'stats' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base sm:text-lg font-extrabold text-white">
                        Platform Stats Counters
                      </h2>
                      <p className="text-xs text-slate-400">
                        Manually set the Global Players count and Daily Tournaments count shown on the home page
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        persistConfig(draft, 'stats', 'Platform stats saved & published.')
                      }
                      disabled={savingSection === 'stats'}
                      className="min-h-[38px] px-4 rounded-xl bg-gradient-to-b from-[#FCE18D] to-[#DC9A2E] text-[#171122] font-extrabold text-xs flex items-center gap-1.5 hover:brightness-105 disabled:opacity-60 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>
                        {savingSection === 'stats' ? 'Saving...' : 'Save Platform Stats'}
                      </span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {draft.stats[0] && (
                      <div className="rounded-xl bg-[#0D101D] border border-[#2C314D] p-4 space-y-3">
                        <div className="flex items-center gap-2.5">
                          <Users className="w-5 h-5 text-[#9D5CFF]" />
                          <h3 className="text-sm font-extrabold text-white">
                            Global Number of Players
                          </h3>
                        </div>

                        <div>
                          <label
                            htmlFor="stat-players-value"
                            className="block text-xs font-semibold text-slate-300 mb-1"
                          >
                            Global Players Count
                          </label>
                          <input
                            id="stat-players-value"
                            type="text"
                            maxLength={20}
                            value={draft.stats[0].value}
                            onChange={(e) => {
                              const val = e.target.value;
                              setDraft((prev) => {
                                const next = structuredClone(prev);
                                if (next.stats[0]) next.stats[0].value = val;
                                return next;
                              });
                              setStatsDirty(true);
                            }}
                            placeholder="e.g. 120K+ or Global"
                            className="w-full min-h-[42px] rounded-xl bg-[#161A2E] border border-[#353B5B] focus:border-[#F4C867] focus:outline-none px-3.5 text-sm font-bold text-white placeholder:text-slate-500 tabular-nums"
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label
                              htmlFor="stat-players-label"
                              className="block text-[11px] font-semibold text-slate-400 mb-1"
                            >
                              Card Label
                            </label>
                            <input
                              id="stat-players-label"
                              type="text"
                              maxLength={30}
                              value={draft.stats[0].label}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDraft((prev) => {
                                  const next = structuredClone(prev);
                                  if (next.stats[0]) next.stats[0].label = val;
                                  return next;
                                });
                                setStatsDirty(true);
                              }}
                              className="w-full min-h-[38px] rounded-lg bg-[#161A2E] border border-[#353B5B] focus:border-[#F4C867] focus:outline-none px-3 text-xs text-white"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor="stat-players-badge"
                              className="block text-[11px] font-semibold text-slate-400 mb-1"
                            >
                              Gold Badge Text
                            </label>
                            <input
                              id="stat-players-badge"
                              type="text"
                              maxLength={30}
                              value={draft.stats[0].badge}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDraft((prev) => {
                                  const next = structuredClone(prev);
                                  if (next.stats[0]) next.stats[0].badge = val;
                                  return next;
                                });
                                setStatsDirty(true);
                              }}
                              className="w-full min-h-[38px] rounded-lg bg-[#161A2E] border border-[#353B5B] focus:border-[#F4C867] focus:outline-none px-3 text-xs text-white"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {draft.stats[1] && (
                      <div className="rounded-xl bg-[#0D101D] border border-[#2C314D] p-4 space-y-3">
                        <div className="flex items-center gap-2.5">
                          <Trophy className="w-5 h-5 text-[#F4C867]" />
                          <h3 className="text-sm font-extrabold text-white">
                            Number of Daily Tournaments
                          </h3>
                        </div>

                        <div>
                          <label
                            htmlFor="stat-tournaments-value"
                            className="block text-xs font-semibold text-slate-300 mb-1"
                          >
                            Daily Tournaments Count
                          </label>
                          <input
                            id="stat-tournaments-value"
                            type="text"
                            maxLength={20}
                            value={draft.stats[1].value}
                            onChange={(e) => {
                              const val = e.target.value;
                              setDraft((prev) => {
                                const next = structuredClone(prev);
                                if (next.stats[1]) next.stats[1].value = val;
                                return next;
                              });
                              setStatsDirty(true);
                            }}
                            placeholder="e.g. 25 or Daily"
                            className="w-full min-h-[42px] rounded-xl bg-[#161A2E] border border-[#353B5B] focus:border-[#F4C867] focus:outline-none px-3.5 text-sm font-bold text-white placeholder:text-slate-500 tabular-nums"
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label
                              htmlFor="stat-tournaments-label"
                              className="block text-[11px] font-semibold text-slate-400 mb-1"
                            >
                              Card Label
                            </label>
                            <input
                              id="stat-tournaments-label"
                              type="text"
                              maxLength={30}
                              value={draft.stats[1].label}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDraft((prev) => {
                                  const next = structuredClone(prev);
                                  if (next.stats[1]) next.stats[1].label = val;
                                  return next;
                                });
                                setStatsDirty(true);
                              }}
                              className="w-full min-h-[38px] rounded-lg bg-[#161A2E] border border-[#353B5B] focus:border-[#F4C867] focus:outline-none px-3 text-xs text-white"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor="stat-tournaments-badge"
                              className="block text-[11px] font-semibold text-slate-400 mb-1"
                            >
                              Gold Badge Text
                            </label>
                            <input
                              id="stat-tournaments-badge"
                              type="text"
                              maxLength={30}
                              value={draft.stats[1].badge}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDraft((prev) => {
                                  const next = structuredClone(prev);
                                  if (next.stats[1]) next.stats[1].badge = val;
                                  return next;
                                });
                                setStatsDirty(true);
                              }}
                              className="w-full min-h-[38px] rounded-lg bg-[#161A2E] border border-[#353B5B] focus:border-[#F4C867] focus:outline-none px-3 text-xs text-white"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
};
