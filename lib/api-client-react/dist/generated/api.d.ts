import type { QueryKey, UseMutationOptions, UseMutationResult, UseQueryOptions, UseQueryResult } from '@tanstack/react-query';
import type { AvatarSession, AvatarSessionInput, AvatarSpeakInput, AvatarSpeakResult, AvatarStatus, AvatarStatusInput, AvatarStopInput, DirectionsInput, DirectionsResult, HealthStatus, PlaceSearchInput, PlaceSearchResult, RageMessageInput, RageQuip, RageQuipInput, RageRantInput, RageSpeakInput, RageVoiceMessageInput, TranscribeInput, TranscribeResult } from './api.schemas';
import { customFetch } from '../custom-fetch';
import type { ErrorType, BodyType } from '../custom-fetch';
type AwaitedInput<T> = PromiseLike<T> | T;
type Awaited<O> = O extends AwaitedInput<infer T> ? T : never;
type SecondParameter<T extends (...args: never) => unknown> = Parameters<T>[1];
export declare const getHealthCheckUrl: () => string;
/**
 * Returns server health status
 * @summary Health check
 */
export declare const healthCheck: (options?: Parameters<typeof customFetch>[1]) => Promise<HealthStatus>;
export declare const getHealthCheckQueryKey: () => readonly ["/api/healthz"];
export declare const getHealthCheckQueryOptions: <TData = Awaited<ReturnType<typeof healthCheck>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof healthCheck>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}) => UseQueryOptions<Awaited<ReturnType<typeof healthCheck>>, TError, TData> & {
    queryKey: QueryKey;
};
export type HealthCheckQueryResult = NonNullable<Awaited<ReturnType<typeof healthCheck>>>;
export type HealthCheckQueryError = ErrorType<unknown>;
/**
 * @summary Health check
 */
export declare function useHealthCheck<TData = Awaited<ReturnType<typeof healthCheck>>, TError = ErrorType<unknown>>(options?: {
    query?: UseQueryOptions<Awaited<ReturnType<typeof healthCheck>>, TError, TData>;
    request?: SecondParameter<typeof customFetch>;
}): UseQueryResult<TData, TError> & {
    queryKey: QueryKey;
};
export declare const getSendRageMessageUrl: () => string;
/**
 * @summary Send a text message to Road Rage and receive a streaming text response
 */
export declare const sendRageMessage: (rageMessageInput: RageMessageInput, options?: Parameters<typeof customFetch>[1]) => Promise<unknown>;
export declare const getSendRageMessageMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof sendRageMessage>>, TError, {
        data: BodyType<RageMessageInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof sendRageMessage>>, TError, {
    data: BodyType<RageMessageInput>;
}, TContext>;
export type SendRageMessageMutationResult = NonNullable<Awaited<ReturnType<typeof sendRageMessage>>>;
export type SendRageMessageMutationBody = BodyType<RageMessageInput>;
export type SendRageMessageMutationError = ErrorType<unknown>;
/**
* @summary Send a text message to Road Rage and receive a streaming text response
*/
export declare const useSendRageMessage: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof sendRageMessage>>, TError, {
        data: BodyType<RageMessageInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof sendRageMessage>>, TError, {
    data: BodyType<RageMessageInput>;
}, TContext>;
export declare const getSendRageVoiceMessageUrl: () => string;
/**
 * Speech-to-speech flow. Accepts base64-encoded audio input and streams back
 * transcript and audio events as SSE.
 * @summary Send audio to Road Rage and receive a streaming voice response
 */
export declare const sendRageVoiceMessage: (rageVoiceMessageInput: RageVoiceMessageInput, options?: Parameters<typeof customFetch>[1]) => Promise<unknown>;
export declare const getSendRageVoiceMessageMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof sendRageVoiceMessage>>, TError, {
        data: BodyType<RageVoiceMessageInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof sendRageVoiceMessage>>, TError, {
    data: BodyType<RageVoiceMessageInput>;
}, TContext>;
export type SendRageVoiceMessageMutationResult = NonNullable<Awaited<ReturnType<typeof sendRageVoiceMessage>>>;
export type SendRageVoiceMessageMutationBody = BodyType<RageVoiceMessageInput>;
export type SendRageVoiceMessageMutationError = ErrorType<unknown>;
/**
* @summary Send audio to Road Rage and receive a streaming voice response
*/
export declare const useSendRageVoiceMessage: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof sendRageVoiceMessage>>, TError, {
        data: BodyType<RageVoiceMessageInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof sendRageVoiceMessage>>, TError, {
    data: BodyType<RageVoiceMessageInput>;
}, TContext>;
export declare const getSpeakRageLineUrl: () => string;
/**
 * Text-to-speech for navigation events (turn instructions, wrong-turn rants,
 * destination roasts). Returns SSE stream of base64 audio chunks.
 * @summary Convert a Road Rage line of text into spoken audio
 */
export declare const speakRageLine: (rageSpeakInput: RageSpeakInput, options?: Parameters<typeof customFetch>[1]) => Promise<unknown>;
export declare const getSpeakRageLineMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof speakRageLine>>, TError, {
        data: BodyType<RageSpeakInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof speakRageLine>>, TError, {
    data: BodyType<RageSpeakInput>;
}, TContext>;
export type SpeakRageLineMutationResult = NonNullable<Awaited<ReturnType<typeof speakRageLine>>>;
export type SpeakRageLineMutationBody = BodyType<RageSpeakInput>;
export type SpeakRageLineMutationError = ErrorType<unknown>;
/**
* @summary Convert a Road Rage line of text into spoken audio
*/
export declare const useSpeakRageLine: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof speakRageLine>>, TError, {
        data: BodyType<RageSpeakInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof speakRageLine>>, TError, {
    data: BodyType<RageSpeakInput>;
}, TContext>;
export declare const getGenerateRageQuipUrl: () => string;
/**
 * @summary Generate a context-aware Road Rage quip for a navigation event
 */
export declare const generateRageQuip: (rageQuipInput: RageQuipInput, options?: Parameters<typeof customFetch>[1]) => Promise<RageQuip>;
export declare const getGenerateRageQuipMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof generateRageQuip>>, TError, {
        data: BodyType<RageQuipInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof generateRageQuip>>, TError, {
    data: BodyType<RageQuipInput>;
}, TContext>;
export type GenerateRageQuipMutationResult = NonNullable<Awaited<ReturnType<typeof generateRageQuip>>>;
export type GenerateRageQuipMutationBody = BodyType<RageQuipInput>;
export type GenerateRageQuipMutationError = ErrorType<unknown>;
/**
* @summary Generate a context-aware Road Rage quip for a navigation event
*/
export declare const useGenerateRageQuip: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof generateRageQuip>>, TError, {
        data: BodyType<RageQuipInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof generateRageQuip>>, TError, {
    data: BodyType<RageQuipInput>;
}, TContext>;
export declare const getGenerateRageRantUrl: () => string;
/**
 * @summary Driver vents, Rager goes nuclear on their behalf for ~60 seconds
 */
export declare const generateRageRant: (rageRantInput: RageRantInput, options?: Parameters<typeof customFetch>[1]) => Promise<void>;
export declare const getGenerateRageRantMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof generateRageRant>>, TError, {
        data: BodyType<RageRantInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof generateRageRant>>, TError, {
    data: BodyType<RageRantInput>;
}, TContext>;
export type GenerateRageRantMutationResult = NonNullable<Awaited<ReturnType<typeof generateRageRant>>>;
export type GenerateRageRantMutationBody = BodyType<RageRantInput>;
export type GenerateRageRantMutationError = ErrorType<unknown>;
/**
* @summary Driver vents, Rager goes nuclear on their behalf for ~60 seconds
*/
export declare const useGenerateRageRant: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof generateRageRant>>, TError, {
        data: BodyType<RageRantInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof generateRageRant>>, TError, {
    data: BodyType<RageRantInput>;
}, TContext>;
export declare const getSearchPlacesUrl: () => string;
/**
 * @summary Search for places via Google Places API
 */
export declare const searchPlaces: (placeSearchInput: PlaceSearchInput, options?: Parameters<typeof customFetch>[1]) => Promise<PlaceSearchResult>;
export declare const getSearchPlacesMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof searchPlaces>>, TError, {
        data: BodyType<PlaceSearchInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof searchPlaces>>, TError, {
    data: BodyType<PlaceSearchInput>;
}, TContext>;
export type SearchPlacesMutationResult = NonNullable<Awaited<ReturnType<typeof searchPlaces>>>;
export type SearchPlacesMutationBody = BodyType<PlaceSearchInput>;
export type SearchPlacesMutationError = ErrorType<unknown>;
/**
* @summary Search for places via Google Places API
*/
export declare const useSearchPlaces: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof searchPlaces>>, TError, {
        data: BodyType<PlaceSearchInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof searchPlaces>>, TError, {
    data: BodyType<PlaceSearchInput>;
}, TContext>;
export declare const getGetDirectionsUrl: () => string;
/**
 * @summary Get a driving route via Google Directions API
 */
export declare const getDirections: (directionsInput: DirectionsInput, options?: Parameters<typeof customFetch>[1]) => Promise<DirectionsResult>;
export declare const getGetDirectionsMutationOptions: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof getDirections>>, TError, {
        data: BodyType<DirectionsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof getDirections>>, TError, {
    data: BodyType<DirectionsInput>;
}, TContext>;
export type GetDirectionsMutationResult = NonNullable<Awaited<ReturnType<typeof getDirections>>>;
export type GetDirectionsMutationBody = BodyType<DirectionsInput>;
export type GetDirectionsMutationError = ErrorType<void>;
/**
* @summary Get a driving route via Google Directions API
*/
export declare const useGetDirections: <TError = ErrorType<void>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof getDirections>>, TError, {
        data: BodyType<DirectionsInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof getDirections>>, TError, {
    data: BodyType<DirectionsInput>;
}, TContext>;
export declare const getTranscribeAudioUrl: () => string;
/**
 * @summary Transcribe a short audio clip to text (used for wake-word detection)
 */
export declare const transcribeAudio: (transcribeInput: TranscribeInput, options?: Parameters<typeof customFetch>[1]) => Promise<TranscribeResult>;
export declare const getTranscribeAudioMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof transcribeAudio>>, TError, {
        data: BodyType<TranscribeInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof transcribeAudio>>, TError, {
    data: BodyType<TranscribeInput>;
}, TContext>;
export type TranscribeAudioMutationResult = NonNullable<Awaited<ReturnType<typeof transcribeAudio>>>;
export type TranscribeAudioMutationBody = BodyType<TranscribeInput>;
export type TranscribeAudioMutationError = ErrorType<unknown>;
/**
* @summary Transcribe a short audio clip to text (used for wake-word detection)
*/
export declare const useTranscribeAudio: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof transcribeAudio>>, TError, {
        data: BodyType<TranscribeInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof transcribeAudio>>, TError, {
    data: BodyType<TranscribeInput>;
}, TContext>;
export declare const getCreateAvatarSessionUrl: () => string;
/**
 * @summary Create and start a LiveAvatar LITE session
 */
export declare const createAvatarSession: (avatarSessionInput?: AvatarSessionInput, options?: Parameters<typeof customFetch>[1]) => Promise<AvatarSession>;
export declare const getCreateAvatarSessionMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createAvatarSession>>, TError, {
        data?: BodyType<AvatarSessionInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof createAvatarSession>>, TError, {
    data?: BodyType<AvatarSessionInput>;
}, TContext>;
export type CreateAvatarSessionMutationResult = NonNullable<Awaited<ReturnType<typeof createAvatarSession>>>;
export type CreateAvatarSessionMutationBody = BodyType<AvatarSessionInput> | undefined;
export type CreateAvatarSessionMutationError = ErrorType<unknown>;
/**
* @summary Create and start a LiveAvatar LITE session
*/
export declare const useCreateAvatarSession: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof createAvatarSession>>, TError, {
        data?: BodyType<AvatarSessionInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof createAvatarSession>>, TError, {
    data?: BodyType<AvatarSessionInput>;
}, TContext>;
export declare const getSpeakAvatarLineUrl: () => string;
/**
 * @summary Make the live avatar speak a line (server runs TTS and streams to LiveAvatar)
 */
export declare const speakAvatarLine: (avatarSpeakInput: AvatarSpeakInput, options?: Parameters<typeof customFetch>[1]) => Promise<AvatarSpeakResult>;
export declare const getSpeakAvatarLineMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof speakAvatarLine>>, TError, {
        data: BodyType<AvatarSpeakInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof speakAvatarLine>>, TError, {
    data: BodyType<AvatarSpeakInput>;
}, TContext>;
export type SpeakAvatarLineMutationResult = NonNullable<Awaited<ReturnType<typeof speakAvatarLine>>>;
export type SpeakAvatarLineMutationBody = BodyType<AvatarSpeakInput>;
export type SpeakAvatarLineMutationError = ErrorType<unknown>;
/**
* @summary Make the live avatar speak a line (server runs TTS and streams to LiveAvatar)
*/
export declare const useSpeakAvatarLine: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof speakAvatarLine>>, TError, {
        data: BodyType<AvatarSpeakInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof speakAvatarLine>>, TError, {
    data: BodyType<AvatarSpeakInput>;
}, TContext>;
export declare const getGetAvatarStatusUrl: () => string;
/**
 * @summary Check whether a LiveAvatar session is still alive on the server
 */
export declare const getAvatarStatus: (avatarStatusInput: AvatarStatusInput, options?: Parameters<typeof customFetch>[1]) => Promise<AvatarStatus>;
export declare const getGetAvatarStatusMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof getAvatarStatus>>, TError, {
        data: BodyType<AvatarStatusInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof getAvatarStatus>>, TError, {
    data: BodyType<AvatarStatusInput>;
}, TContext>;
export type GetAvatarStatusMutationResult = NonNullable<Awaited<ReturnType<typeof getAvatarStatus>>>;
export type GetAvatarStatusMutationBody = BodyType<AvatarStatusInput>;
export type GetAvatarStatusMutationError = ErrorType<unknown>;
/**
* @summary Check whether a LiveAvatar session is still alive on the server
*/
export declare const useGetAvatarStatus: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof getAvatarStatus>>, TError, {
        data: BodyType<AvatarStatusInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof getAvatarStatus>>, TError, {
    data: BodyType<AvatarStatusInput>;
}, TContext>;
export declare const getStopAvatarSessionUrl: () => string;
/**
 * @summary Stop a LiveAvatar session
 */
export declare const stopAvatarSession: (avatarStopInput: AvatarStopInput, options?: Parameters<typeof customFetch>[1]) => Promise<AvatarSpeakResult>;
export declare const getStopAvatarSessionMutationOptions: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof stopAvatarSession>>, TError, {
        data: BodyType<AvatarStopInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationOptions<Awaited<ReturnType<typeof stopAvatarSession>>, TError, {
    data: BodyType<AvatarStopInput>;
}, TContext>;
export type StopAvatarSessionMutationResult = NonNullable<Awaited<ReturnType<typeof stopAvatarSession>>>;
export type StopAvatarSessionMutationBody = BodyType<AvatarStopInput>;
export type StopAvatarSessionMutationError = ErrorType<unknown>;
/**
* @summary Stop a LiveAvatar session
*/
export declare const useStopAvatarSession: <TError = ErrorType<unknown>, TContext = unknown>(options?: {
    mutation?: UseMutationOptions<Awaited<ReturnType<typeof stopAvatarSession>>, TError, {
        data: BodyType<AvatarStopInput>;
    }, TContext>;
    request?: SecondParameter<typeof customFetch>;
}) => UseMutationResult<Awaited<ReturnType<typeof stopAvatarSession>>, TError, {
    data: BodyType<AvatarStopInput>;
}, TContext>;
export {};
//# sourceMappingURL=api.d.ts.map