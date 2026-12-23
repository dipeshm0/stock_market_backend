// Never include the driver's message, URI or host names in logs.
function errorCodes(error: unknown) {
  const codes = new Set<string>()
  function inspect(value: unknown) {
    if (!value || typeof value !== 'object') return
    if ('code' in value) codes.add(String(value.code))
    if ('cause' in value && value.cause && typeof value.cause === 'object' && 'code' in value.cause) {
      codes.add(String(value.cause.code))
    }
  }
  inspect(error)
  if (error && typeof error === 'object' && 'reason' in error) {
    const reason = error.reason
    if (reason && typeof reason === 'object' && 'servers' in reason && reason.servers instanceof Map) {
      for (const entry of reason.servers.values()) inspect(entry?.error)
    }
  }
  return (...keys: string[]) => keys.some((k) => codes.has(k))
}

export function retryableConnectionError(error: unknown): boolean {
  const has = errorCodes(error)
  if (has('13', '18', '8000')) return false
  return (
    has('ENOTFOUND', 'ENODATA', 'ESERVFAIL', 'EAI_AGAIN', 'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED') ||
    (error instanceof Error &&
      ['MongooseServerSelectionError', 'MongoServerSelectionError'].includes(error.name))
  )
}

export function databaseError(error: unknown, atlas: boolean): string {
  const has = errorCodes(error)
  if (has('ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR')) {
    return atlas
      ? 'Atlas rejected the TLS handshake. Check the project IP Access List for this computer’s current public IP, cluster status and network TLS filtering. Authentication was not reached.'
      : 'MongoDB rejected the TLS handshake. Check server access rules and TLS configuration.'
  }
  if (
    has(
      'CERT_HAS_EXPIRED',
      'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      'SELF_SIGNED_CERT_IN_CHAIN',
      'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
      'ERR_TLS_CERT_ALTNAME_INVALID'
    )
  ) {
    return 'MongoDB certificate verification failed. Check the certificate chain, system clock and TLS inspection.'
  }
  if (has('ENOTFOUND', 'ENODATA', 'ESERVFAIL', 'EAI_AGAIN')) {
    return 'MongoDB DNS lookup failed. Check the cluster address, cluster status and DNS resolver.'
  }
  if (has('18', '8000'))
    return 'MongoDB rejected authentication. Check the database username, password encoding and authentication database.'
  if (has('13'))
    return 'MongoDB denied access. Check the database name and the database user’s permissions.'
  if (retryableConnectionError(error)) {
    return atlas
      ? 'Cannot reach Atlas. Check cluster status, the project IP Access List and outbound network access.'
      : 'Cannot reach MongoDB. Check the replica set, address, port and network access.'
  }
  if (error instanceof Error && error.name === 'MongoParseError')
    return 'Invalid MongoDB connection string. Check MONGODB_URI and password encoding.'
  return 'Check the database configuration and replica set. No application data was logged.'
}
