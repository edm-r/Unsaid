export function protectionErrorMessage(error: string | null): string | null {
  switch (error) {
    case 'storage': return 'La préférence de protection ne peut pas être vérifiée. Réessaie pour ouvrir ton espace en sécurité.';
    case 'unavailable': return 'Configure la biométrie ou un code de verrouillage dans les réglages de ton téléphone, puis réessaie.';
    case 'cancelled': return 'Vérification annulée.';
    case 'verification': return 'La vérification n’a pas abouti. Réessaie avec la biométrie ou le code de ton téléphone.';
    case 'native': return 'La protection de cet appareil est momentanément indisponible. Réessaie.';
    default: return null;
  }
}
