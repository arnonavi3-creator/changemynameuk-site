/* Supabase project for customer accounts (London region).
   Both values are public by design: the key is the "publishable" (or "anon")
   key, and row level security in supabase/schema.sql decides what each person
   can see. Never put the secret / service_role key here.
   Leave url empty to switch accounts off: the site then works exactly as
   before, saving only in the visitor's browser. */
window.CMN_SUPABASE = {
  url: 'https://tgsoricyjpvtaqgewfip.supabase.co',
  key: 'sb_publishable_v4jfXPCJhIcs4sCGroF2hg_s_kzZ9AK',
  /* true = the "Save your checklist" / "Save your tracker" sign-in box shows
     on the live site (on since 23 Dec 2026). false = it only shows on deploy
     previews and localhost. The admin page works either way. */
  publicSignIn: true
};
