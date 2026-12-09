import axios from 'axios';

/**
 * Turns any service's standard error shape ({ errors[], exceptionMessage }) into readable
 * messages. Same contract as orders/api.ts `errorMessages`.
 */
export function errorMessages(error: unknown): string[] {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as
      { errors?: string[]; exceptionMessage?: string } | undefined;
    if (data?.errors?.length) return data.errors;
    if (data?.exceptionMessage) return [data.exceptionMessage];
    if (!error.response)
      return [`Cannot reach the server (${error.message}). Is the service running?`];
    return [error.message];
  }
  return [error instanceof Error ? error.message : 'Something went wrong'];
}
