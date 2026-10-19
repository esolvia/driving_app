--
-- PostgreSQL database dump
--

\restrict biSmFh0ywd7o9CbZMOlSeB9fTni4661jbqYlZa6q6kKeJzvLc1PolFosyFKz1U4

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

--
-- Name: conversations conversations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_pkey PRIMARY KEY (id);


--
-- Name: hazards hazards_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hazards
    ADD CONSTRAINT hazards_pkey PRIMARY KEY (id);


--
-- Name: messages messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_pkey PRIMARY KEY (id);


--
-- Name: rr_camera_reports rr_camera_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_camera_reports
    ADD CONSTRAINT rr_camera_reports_pkey PRIMARY KEY (id);


--
-- Name: rr_client_crashes rr_client_crashes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_client_crashes
    ADD CONSTRAINT rr_client_crashes_pkey PRIMARY KEY (id);


--
-- Name: rr_companion_memory rr_companion_memory_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_companion_memory
    ADD CONSTRAINT rr_companion_memory_pkey PRIMARY KEY (user_id);


--
-- Name: rr_companion_profile rr_companion_profile_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_companion_profile
    ADD CONSTRAINT rr_companion_profile_pkey PRIMARY KEY (user_id);


--
-- Name: rr_deleted_phone_tombstones rr_deleted_phone_tombstones_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_deleted_phone_tombstones
    ADD CONSTRAINT rr_deleted_phone_tombstones_pkey PRIMARY KEY (phone_hash);


--
-- Name: rr_early_adopter_counter rr_early_adopter_counter_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_early_adopter_counter
    ADD CONSTRAINT rr_early_adopter_counter_pkey PRIMARY KEY (singleton);


--
-- Name: rr_enemies rr_enemies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_enemies
    ADD CONSTRAINT rr_enemies_pkey PRIMARY KEY (id);


--
-- Name: rr_enemies rr_enemies_user_id_enemy_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_enemies
    ADD CONSTRAINT rr_enemies_user_id_enemy_id_key UNIQUE (user_id, enemy_id);


--
-- Name: rr_founding_counter rr_founding_counter_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_founding_counter
    ADD CONSTRAINT rr_founding_counter_pkey PRIMARY KEY (singleton);


--
-- Name: rr_insults rr_insults_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_insults
    ADD CONSTRAINT rr_insults_pkey PRIMARY KEY (id);


--
-- Name: rr_otp_rate_limit rr_otp_rate_limit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_otp_rate_limit
    ADD CONSTRAINT rr_otp_rate_limit_pkey PRIMARY KEY (phone);


--
-- Name: rr_phone_otp rr_phone_otp_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_phone_otp
    ADD CONSTRAINT rr_phone_otp_pkey PRIMARY KEY (id);


--
-- Name: rr_pokes rr_pokes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_pokes
    ADD CONSTRAINT rr_pokes_pkey PRIMARY KEY (id);


--
-- Name: rr_users rr_users_clerk_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_users
    ADD CONSTRAINT rr_users_clerk_id_key UNIQUE (clerk_id);


--
-- Name: rr_users rr_users_phone_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_users
    ADD CONSTRAINT rr_users_phone_key UNIQUE (phone);


--
-- Name: rr_users rr_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_users
    ADD CONSTRAINT rr_users_pkey PRIMARY KEY (id);


--
-- Name: rr_users rr_users_username_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_users
    ADD CONSTRAINT rr_users_username_key UNIQUE (username);


--
-- Name: rr_insults_recipient_undelivered; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rr_insults_recipient_undelivered ON public.rr_insults USING btree (recipient_id) WHERE (delivered = false);


--
-- Name: rr_users_email_case_insensitive_unique_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX rr_users_email_case_insensitive_unique_idx ON public.rr_users USING btree (lower(email)) WHERE (email IS NOT NULL);


--
-- Name: rr_users_email_unique_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX rr_users_email_unique_idx ON public.rr_users USING btree (email) WHERE (email IS NOT NULL);


--
-- Name: messages messages_conversation_id_conversations_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_conversation_id_conversations_id_fk FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;


--
-- Name: rr_companion_memory rr_companion_memory_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_companion_memory
    ADD CONSTRAINT rr_companion_memory_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.rr_users(id) ON DELETE CASCADE;


--
-- Name: rr_companion_profile rr_companion_profile_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_companion_profile
    ADD CONSTRAINT rr_companion_profile_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.rr_users(id) ON DELETE CASCADE;


--
-- Name: rr_enemies rr_enemies_enemy_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_enemies
    ADD CONSTRAINT rr_enemies_enemy_id_fkey FOREIGN KEY (enemy_id) REFERENCES public.rr_users(id) ON DELETE CASCADE;


--
-- Name: rr_enemies rr_enemies_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_enemies
    ADD CONSTRAINT rr_enemies_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.rr_users(id) ON DELETE CASCADE;


--
-- Name: rr_insults rr_insults_recipient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_insults
    ADD CONSTRAINT rr_insults_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.rr_users(id) ON DELETE CASCADE;


--
-- Name: rr_insults rr_insults_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_insults
    ADD CONSTRAINT rr_insults_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.rr_users(id) ON DELETE CASCADE;


--
-- Name: rr_pokes rr_pokes_recipient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_pokes
    ADD CONSTRAINT rr_pokes_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.rr_users(id) ON DELETE CASCADE;


--
-- Name: rr_pokes rr_pokes_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rr_pokes
    ADD CONSTRAINT rr_pokes_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.rr_users(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--

\unrestrict biSmFh0ywd7o9CbZMOlSeB9fTni4661jbqYlZa6q6kKeJzvLc1PolFosyFKz1U4

