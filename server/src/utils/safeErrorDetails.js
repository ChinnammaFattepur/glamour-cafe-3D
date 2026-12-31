const safeErrorNamePattern = /^[A-Z][A-Za-z0-9]{0,39}$/;

export function safeErrorDetails(error) {
  const errorName = typeof error?.name === 'string' && safeErrorNamePattern.test(error.name)
    ? error.name
    : 'Error';
  return {
    errorName,
    ...(Number.isSafeInteger(error?.code) ? { errorCode: error.code } : {}),
  };
}
