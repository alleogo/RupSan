// Client-side mirror of the server's yatra rules, used to decide which buttons to show.
// The server enforces them regardless.
const idOf = (value) => (value && value._id ? String(value._id) : value ? String(value) : null);

export const userCentreId = (user) => idOf(user?.centreId);

// Its main manager or a co-manager
export const isYatraManager = (user, yatra) => {
  if (!user || !yatra) return false;
  const me = String(user._id || user.id);
  return idOf(yatra.createdBy) === me || (yatra.managers || []).some(m => idOf(m) === me);
};

// "Asha Rao" or "Asha Rao + Ravi Das" (main manager first, then co-managers)
export const managerNames = (yatra) => [yatra?.createdBy, ...(yatra?.managers || [])]
  .filter(m => m && m.firstName)
  .map(m => `${m.firstName} ${m.lastName || ''}`.trim())
  .join(' + ');

// Its managers, or an admin of its centre (any admin for yatras from before centres)
export const canManageYatra = (user, yatra) => {
  if (!user || !yatra) return false;
  if (isYatraManager(user, yatra)) return true;
  if (user.role !== 'Admin' || !userCentreId(user)) return false;
  return !yatra.centre || idOf(yatra.centre) === userCentreId(user);
};

// Describe who can see a yatra, e.g. "Vrindavan + Mayapur" or "All centres"
export const visibilityLabel = (yatra) => {
  if (!yatra.centre) return 'All centres';
  if (yatra.visibility?.allCentres) return 'All centres';
  const names = [yatra.centre.name, ...(yatra.visibility?.centres || []).map(c => c.name)].filter(Boolean);
  return names.join(' + ');
};

export const visibilityValue = (yatra) => ({
  // Yatras from before centres are visible to every centre
  allCentres: !yatra?.centre || Boolean(yatra?.visibility?.allCentres),
  centres: (yatra?.visibility?.centres || []).map(idOf)
});
