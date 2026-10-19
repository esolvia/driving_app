--
-- PostgreSQL database dump
--

\restrict ImD4CqcHd3X3udxOihv5sL5Jy86eFCsiMWKdVAwKOj7XDKX0TIc7vEKD8K3xd46

-- Dumped from database version 16.10
-- Dumped by pg_dump version 16.10

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: conversations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.conversations (
    id integer NOT NULL,
    title text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: conversations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.conversations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: conversations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.conversations_id_seq OWNED BY public.conversations.id;


--
-- Name: hazards; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hazards (
    id text NOT NULL,
    kind text NOT NULL,
    lat real NOT NULL,
    lon real NOT NULL,
    note text,
    reports integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone NOT NULL,
    last_confirmed_at timestamp with time zone
);


--
-- Name: messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.messages (
    id integer NOT NULL,
    conversation_id integer NOT NULL,
    role text NOT NULL,
    content text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: messages_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.messages_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: messages_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.messages_id_seq OWNED BY public.messages.id;


--
-- Name: rr_camera_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rr_camera_reports (
    id bigint NOT NULL,
    lat double precision NOT NULL,
    lon double precision NOT NULL,
    direction double precision,
    note text,
    reports integer DEFAULT 1 NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: rr_camera_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.rr_camera_reports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: rr_camera_reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.rr_camera_reports_id_seq OWNED BY public.rr_camera_reports.id;


--
-- Name: rr_client_crashes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rr_client_crashes (
    id bigint NOT NULL,
    message text NOT NULL,
    stack text,
    is_fatal boolean DEFAULT true NOT NULL,
    source text,
    platform text,
    os_version text,
    app_version text,
    extra text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: rr_client_crashes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.rr_client_crashes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: rr_client_crashes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.rr_client_crashes_id_seq OWNED BY public.rr_client_crashes.id;


--
-- Name: rr_companion_memory; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rr_companion_memory (
    user_id integer NOT NULL,
    memory_summary text DEFAULT ''::text NOT NULL,
    trip_count integer DEFAULT 0 NOT NULL,
    last_updated timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: rr_companion_profile; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rr_companion_profile (
    user_id integer NOT NULL,
    character_type text DEFAULT 'karen'::text NOT NULL,
    cultural_voice text DEFAULT 'american'::text NOT NULL,
    sex text DEFAULT 'female'::text NOT NULL,
    age_bracket text DEFAULT 'middle'::text NOT NULL,
    personality_dial integer DEFAULT 100 NOT NULL,
    tone_dial integer DEFAULT 80 NOT NULL,
    profanity_level text DEFAULT 'unhinged'::text NOT NULL,
    sexual_content_level text DEFAULT 'none'::text NOT NULL,
    frequency_dial integer DEFAULT 100 NOT NULL,
    companion_name text DEFAULT 'Karen'::text NOT NULL,
    portrait_url text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    wizard_completed boolean DEFAULT false NOT NULL,
    speak_language text DEFAULT 'en'::text NOT NULL,
    ethnicity text DEFAULT 'white'::text NOT NULL,
    reply_length text DEFAULT 'medium'::text NOT NULL,
    interview_answers jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT rr_companion_profile_frequency_dial_check CHECK (((frequency_dial >= 0) AND (frequency_dial <= 100))),
    CONSTRAINT rr_companion_profile_personality_dial_check CHECK (((personality_dial >= 0) AND (personality_dial <= 100))),
    CONSTRAINT rr_companion_profile_tone_dial_check CHECK (((tone_dial >= 0) AND (tone_dial <= 100)))
);


--
-- Name: rr_deleted_phone_tombstones; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rr_deleted_phone_tombstones (
    phone_hash text NOT NULL,
    deleted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: rr_early_adopter_counter; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rr_early_adopter_counter (
    singleton integer DEFAULT 1 NOT NULL,
    taken integer DEFAULT 0 NOT NULL,
    CONSTRAINT early_adopter_counter_singleton CHECK ((singleton = 1))
);


--
-- Name: rr_enemies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rr_enemies (
    id integer NOT NULL,
    user_id integer,
    enemy_id integer,
    status text DEFAULT 'pending'::text,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: rr_enemies_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.rr_enemies_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: rr_enemies_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.rr_enemies_id_seq OWNED BY public.rr_enemies.id;


--
-- Name: rr_founding_counter; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rr_founding_counter (
    singleton integer DEFAULT 1 NOT NULL,
    taken integer DEFAULT 0 NOT NULL,
    CONSTRAINT founding_counter_singleton CHECK ((singleton = 1))
);


--
-- Name: rr_insults; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rr_insults (
    id integer NOT NULL,
    sender_id integer,
    recipient_id integer,
    message text NOT NULL,
    delivered boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: rr_insults_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.rr_insults_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: rr_insults_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.rr_insults_id_seq OWNED BY public.rr_insults.id;


--
-- Name: rr_otp_rate_limit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rr_otp_rate_limit (
    phone text NOT NULL,
    count integer DEFAULT 1 NOT NULL,
    window_start timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: rr_phone_otp; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rr_phone_otp (
    id integer NOT NULL,
    phone text NOT NULL,
    code text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: rr_phone_otp_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.rr_phone_otp_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: rr_phone_otp_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.rr_phone_otp_id_seq OWNED BY public.rr_phone_otp.id;


--
-- Name: rr_pokes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rr_pokes (
    id integer NOT NULL,
    sender_id integer NOT NULL,
    recipient_id integer NOT NULL,
    note text,
    delivered boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: rr_pokes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.rr_pokes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: rr_pokes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.rr_pokes_id_seq OWNED BY public.rr_pokes.id;


--
-- Name: rr_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rr_users (
    id integer NOT NULL,
    clerk_id text,
    name text NOT NULL,
    email text,
    phone text,
    phone_verified boolean DEFAULT false,
    username text,
    created_at timestamp with time zone DEFAULT now(),
    push_token text,
    first_name text,
    last_name text,
    nickname text,
    country text,
    state text,
    age integer,
    occupation text,
    is_founding_member boolean DEFAULT false NOT NULL,
    subscription_active boolean DEFAULT false NOT NULL,
    is_early_adopter boolean DEFAULT false NOT NULL,
    early_adopter_expires_at timestamp with time zone
);


--
-- Name: rr_users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.rr_users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: rr_users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.rr_users_id_seq OWNED BY public.rr_users.id;


--
-- Name: conversations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conversations ALTER COLUMN id SET DEFAULT nextval('public.conversations_id_seq'::regclass);


--
-- Name: messages id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages ALTER COLUMN id SET DEFAULT nextval('public.messages_id_seq'::regclass);


--
-- Name: rr_camera_reports id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_camera_reports ALTER COLUMN id SET DEFAULT nextval('public.rr_camera_reports_id_seq'::regclass);


--
-- Name: rr_client_crashes id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_client_crashes ALTER COLUMN id SET DEFAULT nextval('public.rr_client_crashes_id_seq'::regclass);


--
-- Name: rr_enemies id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_enemies ALTER COLUMN id SET DEFAULT nextval('public.rr_enemies_id_seq'::regclass);


--
-- Name: rr_insults id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_insults ALTER COLUMN id SET DEFAULT nextval('public.rr_insults_id_seq'::regclass);


--
-- Name: rr_phone_otp id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_phone_otp ALTER COLUMN id SET DEFAULT nextval('public.rr_phone_otp_id_seq'::regclass);


--
-- Name: rr_pokes id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_pokes ALTER COLUMN id SET DEFAULT nextval('public.rr_pokes_id_seq'::regclass);


--
-- Name: rr_users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_users ALTER COLUMN id SET DEFAULT nextval('public.rr_users_id_seq'::regclass);


--
-- PostgreSQL database dump complete
--

\unrestrict ImD4CqcHd3X3udxOihv5sL5Jy86eFCsiMWKdVAwKOj7XDKX0TIc7vEKD8K3xd46

