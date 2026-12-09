import { MigrationInterface, QueryRunner } from 'typeorm';

export class DemoPublisher1790000003000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TABLE public.system_first_user (
        singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
        user_id uuid NOT NULL
      );
      REVOKE ALL ON public.system_first_user FROM PUBLIC, identitybox_app;
      INSERT INTO public.system_first_user(user_id)
        SELECT id FROM public.users ORDER BY created_at,id LIMIT 1;
      CREATE FUNCTION public.capture_first_user() RETURNS trigger
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
      BEGIN
        INSERT INTO public.system_first_user(user_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
        RETURN NEW;
      END $$;
      REVOKE ALL ON FUNCTION public.capture_first_user() FROM PUBLIC;
      CREATE TRIGGER capture_first_user AFTER INSERT ON public.users
        FOR EACH ROW EXECUTE FUNCTION public.capture_first_user();
      CREATE FUNCTION public.can_publish_demo(u uuid) RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
        SELECT EXISTS(SELECT 1 FROM public.system_first_user WHERE user_id=u)
      $$;
      REVOKE ALL ON FUNCTION public.can_publish_demo(uuid) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.can_publish_demo(uuid) TO identitybox_app;
      ALTER FUNCTION public.change_tenant_mode(uuid,uuid,text) RENAME TO change_tenant_mode_internal;
      REVOKE ALL ON FUNCTION public.change_tenant_mode_internal(uuid,uuid,text) FROM identitybox_app;
      CREATE FUNCTION public.change_tenant_mode(t uuid,u uuid,target text) RETURNS text
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
      BEGIN
        IF target='demo' AND NOT public.can_publish_demo(u) THEN
          RAISE EXCEPTION 'Only the first system user can publish demos' USING ERRCODE='42501';
        END IF;
        RETURN public.change_tenant_mode_internal(t,u,target);
      END $$;
      REVOKE ALL ON FUNCTION public.change_tenant_mode(uuid,uuid,text) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.change_tenant_mode(uuid,uuid,text) TO identitybox_app;
    `);
  }
  async down(): Promise<void> {
    throw new Error('Demo publisher restriction cannot be reverted automatically');
  }
}
