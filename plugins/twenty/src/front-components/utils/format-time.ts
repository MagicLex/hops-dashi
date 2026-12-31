export const formatTime = (
  value: string | null | undefined,
  locale: string,
): string | null => {
  if (!value || Number.isNaN(Date.parse(value))) {
    return null;
  }

  const options: Intl.DateTimeFormatOptions = {
    dateStyle: 'medium',
    timeStyle: 'short',
  };

  try {
    return new Intl.DateTimeFormat(locale, options).format(new Date(value));
  } catch {
    return new Intl.DateTimeFormat('en', options).format(new Date(value));
  }
};
