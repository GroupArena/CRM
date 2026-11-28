import React, { useState } from 'react';
import { Lock, Mail, ArrowRight, CheckCircle2, RefreshCw, WifiOff } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { DEFAULT_ENTITIES } from '../services/seedData';
import { BrandLogo } from '../components/ui/BrandLogo';
import { resolveAssetUrl } from '../utils/branding';
import { formatFirebaseAuthErrorFr } from '../utils/firebaseErrors';
import { shouldShowDemoModeOption } from '../utils/crmLogic';

export function LoginPage() {
  const {
    loginWithEmail,
    pendingVerificationEmail,
    resendVerificationEmail,
    refreshVerificationStatus,
    logout,
    enterDemoMode,
    firebaseAvailable,
    firestoreOffline,
    firestoreConnectionStatus,
    authConnectionError,
    authAccessError,
    clearAuthAccessError,
    retryFirebaseConnection,
    requestPublicPasswordReset,
  } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const displayedError = errorMsg || authAccessError;

  const showDemoOption = shouldShowDemoModeOption({
    firebaseAvailable,
    firestoreConnectionStatus,
    firestoreOffline,
    authConnectionError,
  });

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password.trim()) {
      setErrorMsg('Veuillez saisir votre adresse email et votre mot de passe.');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    clearAuthAccessError();
    setInfoMsg(null);
    try {
      await loginWithEmail(email, password);
    } catch (err) {
      setErrorMsg(formatFirebaseAuthErrorFr(err));
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    setLoading(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await resendVerificationEmail();
      setInfoMsg(
        `Un email de vérification vient d'être envoyé à ${pendingVerificationEmail}. Cliquez sur le lien reçu puis actualisez.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('too-many-requests')) {
        setErrorMsg('Un email de vérification a déjà été envoyé récemment. Vérifiez votre boîte mail ou patientez un instant.');
      } else {
        setErrorMsg("Impossible d'envoyer l'email de vérification pour le moment.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRefreshVerification = async () => {
    setLoading(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const verified = await refreshVerificationStatus();
      if (!verified && !authConnectionError && !firestoreOffline) {
        setErrorMsg("L'adresse email n'est pas encore marquée comme vérifiée. Cliquez sur le lien reçu par email.");
      }
    } catch (err) {
      setErrorMsg(formatFirebaseAuthErrorFr(err));
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    clearAuthAccessError();
    if (!email.trim()) {
      setErrorMsg('Saisissez d’abord votre adresse email professionnelle ci-dessus.');
      return;
    }
    setLoading(true);
    try {
      await requestPublicPasswordReset(email);
      setInfoMsg(
        `Un lien de réinitialisation du mot de passe vient d'être envoyé à ${email.trim()}.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Impossible d'envoyer le lien de réinitialisation."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen overflow-hidden bg-[#19283E] text-white flex flex-col items-center justify-center px-4 py-10 sm:px-8 sm:py-12">
      {/* Profondeur institutionnelle sobre (Charte Arena Group) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_20%,rgba(34,53,82,0.55)_0%,rgba(25,40,62,0.92)_55%,rgba(18,29,46,1)_100%)]"
      />

      {/* Filigrane discret du monogramme officiel Arena Group */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-8 -right-6 select-none"
      >
        <img
          src={resolveAssetUrl('assets/aistudio/Monogramme_Arena_Dor__204b02cc.png')}
          alt=""
          referrerPolicy="no-referrer"
          className="h-60 w-60 sm:h-72 sm:w-72 object-contain invert hue-rotate-180 mix-blend-screen opacity-[0.09]"
        />
      </div>

      <main className="relative z-10 w-full max-w-[440px]">
        <div className="rounded-2xl border border-[#E1E4EA]/85 bg-white px-7 py-8 sm:px-10 sm:py-10 text-[#19283E] shadow-[0_24px_64px_-16px_rgba(9,16,28,0.65)]">
          <div className="mb-7 text-center">
            <BrandLogo
              entityId="group"
              variant="light"
              alt="Logo officiel Arena Group"
              className="h-14 sm:h-16 max-w-[200px] mx-auto"
              imgClassName="h-full w-auto max-w-full object-contain"
            />
            <h1 className="mt-5 font-display text-2xl font-bold tracking-tight text-[#19283E] text-balance">
              Connexion au CRM
            </h1>
            <p className="mt-1.5 text-sm text-slate-500">
              Accédez à votre espace commercial sécurisé.
            </p>
          </div>

          {displayedError && (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-[#7A1F2B]/25 bg-[#7A1F2B]/8 px-4 py-3 text-sm text-[#7A1F2B]"
            >
              {displayedError}
            </div>
          )}

          {(firestoreOffline || authConnectionError) && !displayedError && (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 space-y-2.5"
            >
              <div className="flex items-start gap-2.5">
                <WifiOff className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  {authConnectionError ??
                    'Cloud Firestore est temporairement inaccessible (réseau lent ou mode hors ligne). Vérifiez votre connexion Internet ou utilisez la démo interactive.'}
                </p>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={async () => {
                  setLoading(true);
                  setErrorMsg(null);
                  const ok = await retryFirebaseConnection();
                  if (ok) {
                    setInfoMsg('Connexion à Cloud Firestore rétablie.');
                  }
                  setLoading(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-400 bg-white px-3 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-100/60 transition-colors disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Réessayer la connexion Firestore
              </button>
            </div>
          )}

          {infoMsg && (
            <div
              role="status"
              className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
            >
              {infoMsg}
            </div>
          )}

          {pendingVerificationEmail ? (
            <div className="space-y-4 rounded-xl border border-[#C9A125]/45 bg-[#C9A125]/8 p-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="h-5 w-5 text-[#AD7300] shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-[#19283E]">
                    Vérification email requise
                  </h2>
                  <p className="mt-1 text-xs text-slate-700 leading-relaxed">
                    Connecté en tant que <strong>{pendingVerificationEmail}</strong>. Pour activer l’accès sécurisé à Firestore, veuillez confirmer votre adresse email.
                  </p>
                </div>
              </div>
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleResendVerification}
                  className="w-full h-10 rounded-lg bg-[#19283E] text-xs font-medium text-white hover:bg-[#223552] transition-colors disabled:opacity-50"
                >
                  Envoyer l’email de vérification
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleRefreshVerification}
                  className="w-full h-10 rounded-lg border border-[#19283E] bg-white text-xs font-medium text-[#19283E] hover:bg-slate-50 transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  J’ai vérifié mon email — Actualiser
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setErrorMsg(null);
                    setInfoMsg(null);
                    void logout();
                  }}
                  className="w-full h-9 text-xs font-medium text-slate-600 hover:text-[#19283E] transition-colors"
                >
                  Changer de compte
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleEmailLogin} className="space-y-4" noValidate>
              <div>
                <label
                  htmlFor="login-email"
                  className="block text-xs font-medium text-[#19283E] mb-1.5"
                >
                  Adresse email professionnelle
                </label>
                <div className="relative">
                  <Mail className="h-4 w-4 text-slate-400 absolute left-3.5 top-3.5 pointer-events-none" />
                  <input
                    id="login-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (authAccessError) clearAuthAccessError();
                    }}
                    placeholder="nom@entreprise.com"
                    className="w-full h-11 rounded-lg border border-[#E1E4EA] bg-white pl-10 pr-3.5 text-sm text-[#19283E] placeholder:text-slate-400 transition-colors focus:border-[#C9A125] focus:ring-2 focus:ring-[#C9A125]/20 focus:outline-none"
                    required
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-medium text-[#19283E]"
                  >
                    Mot de passe
                  </label>
                  <button
                    type="button"
                    disabled={loading || !firebaseAvailable}
                    onClick={handleForgotPassword}
                    className="text-xs font-medium text-[#AD7300] hover:text-[#8f5e00] hover:underline disabled:opacity-50"
                  >
                    Mot de passe oublié ?
                  </button>
                </div>
                <div className="relative">
                  <Lock className="h-4 w-4 text-slate-400 absolute left-3.5 top-3.5 pointer-events-none" />
                  <input
                    id="login-password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (authAccessError) clearAuthAccessError();
                    }}
                    placeholder="••••••••"
                    className="w-full h-11 rounded-lg border border-[#E1E4EA] bg-white pl-10 pr-3.5 text-sm text-[#19283E] placeholder:text-slate-400 transition-colors focus:border-[#C9A125] focus:ring-2 focus:ring-[#C9A125]/20 focus:outline-none"
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || !firebaseAvailable}
                className="mt-1 w-full h-11 rounded-lg bg-[#19283E] border-b-2 border-[#C9A125] text-sm font-semibold text-white hover:bg-[#223552] transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A125]"
              >
                {loading ? 'Connexion en cours...' : 'Se connecter'}
              </button>
            </form>
          )}

          {showDemoOption && (
            <div className="mt-6 pt-5 border-t border-[#E1E4EA]">
              <p className="text-xs text-slate-500 mb-3 text-center leading-relaxed">
                Vous souhaitez tester immédiatement les fonctionnalités multi-entités avec un jeu de données de démonstration ?
              </p>
              <button
                type="button"
                onClick={() => enterDemoMode()}
                className="w-full h-10 rounded-lg border border-[#C9A125]/70 bg-[#C9A125]/10 text-sm font-semibold text-[#19283E] hover:bg-[#C9A125]/20 transition-colors flex items-center justify-center gap-2"
              >
                Accéder à la démo interactive
                <ArrowRight className="h-4 w-4 text-[#AD7300]" />
              </button>
            </div>
          )}
        </div>
      </main>

      {/* Logos des 4 entités du Groupe & Slogan officiel */}
      <footer className="relative z-10 mt-9 w-full max-w-2xl flex flex-col items-center gap-5">
        <div
          aria-label="Entités Arena Group"
          className="grid grid-cols-2 sm:flex sm:flex-wrap items-center justify-center gap-x-8 gap-y-4 sm:gap-x-10"
        >
          {DEFAULT_ENTITIES.map((entity) => (
            <div
              key={entity.id}
              title={entity.name}
              className="flex items-center justify-center px-1"
            >
              <BrandLogo
                entityId={entity.id}
                variant="dark"
                alt={`Logo ${entity.name}`}
                className="h-8 sm:h-9 max-w-[140px] opacity-90 hover:opacity-100 transition-opacity"
                imgClassName="max-h-full w-auto max-w-full object-contain"
              />
            </div>
          ))}
        </div>

        <p className="text-center font-display text-xs sm:text-[13px] tracking-wide text-[#E1E4EA]/80">
          Chaque étape compte. On la{' '}
          <span className="font-semibold text-[#C9A125]">construit</span> avec vous.
        </p>
      </footer>
    </div>
  );
}

