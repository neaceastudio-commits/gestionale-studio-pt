import pg from 'pg'

export default async function scheduled(){
 if(process.env.I011_RESERVE_NEXT!=='1')return Response.json({enabled:false})
 const host=process.env.I011_DB_HOST, user=process.env.I011_DB_USER

 if(!user||!/^i011_worker$/.test(user)||(!/^[a-z0-9.-]+$/.test(host||'')||!process.env.I011_DB_PASSWORD))throw Error('I011_CONFIG')
 const c=new pg.Client({host,user,port:5432,database:'postgres',ssl:{rejectUnauthorized:true},password:process.env.I011_DB_PASSWORD,connectionTimeoutMillis:3000,statement_timeout:8000})
 try{
 await c.connect()
 const {rows:[r]}=await c.query("select session_user=current_user and pg_has_role(current_user,'i011_runner','USAGE') and not pg_has_role(current_user,'service_role','MEMBER') and not rolsuper and not rolbypassrls and not has_table_privilege('public.appointments','INSERT') as ok from pg_roles where rolname=current_user")
 if(!r?.ok)throw Error('I011_ROLE')
 let added=0,review=0
 for(let i=0;i<20;i++){
 const {rows:[{out}]}=await c.query('select i011.tick() out')
 if(!out.enabled)return Response.json({enabled:false,added,review})
 added+=out.added;review+=out.review
 if(!out.more)return Response.json({enabled:true,added,review},{status:review?207:200})
 }
 return Response.json({added,review,more:true},{status:207})
 }catch{throw Error('I011_RESERVE_FAILED')}finally{await c.end()}
}
