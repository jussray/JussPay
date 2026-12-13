// Read the selected source identity without persisting checkout credentials.
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const repository = 'jussray/JussPay';
const ref = 'refs/heads/main';
const endpoint = 'https://api.github.com/repos/jussray/JussPay/git/ref/heads/main';

export async function verifyStagingMain({repo, sha, token, fetchImpl=fetch}={}) {
  if(repo!==repository||typeof sha!=='string'||!/^[0-9a-f]{40}$/.test(sha)||
     sha==='0'.repeat(40)||typeof token!=='string'||!token.trim())return false;
  try{
    const response=await fetchImpl(endpoint,{
      method:'GET',redirect:'error',signal:AbortSignal.timeout(7000),
      headers:{accept:'application/vnd.github+json',authorization:'Bearer '+token, 'cache-control':'no-cache'},
    });
    if(response.status!==200)return false;
    const body=await response.json();
    return body?.ref===ref&&body?.object?.type==='commit'&&body.object.sha===sha;
  }catch{return false;}
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const ok=await verifyStagingMain({
    repo:process.env.GITHUB_REPOSITORY,sha:process.env.GITHUB_SHA,token:process.env.GH_TOKEN,
  });
  if(!ok){
    console.error('STAGING_MAIN_REF_NOT_VERIFIED');
    process.exitCode=1;
  }else{
    console.log('STAGING_MAIN_REF_VERIFIED');
  }
}
