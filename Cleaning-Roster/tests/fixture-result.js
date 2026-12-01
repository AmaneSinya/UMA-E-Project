import {assign} from '../core.js';
// Independent fixture generator for the baseline draw, never imported by the site.
export function fixtureResult(snapshot){
 const {seed,rows,unassigned}=assign(snapshot.areas,snapshot.people,snapshot.date);
 return {...snapshot,cleaning:{version:1,seed,rows:rows.map(r=>({areaId:r.area.id,personIds:r.people.map(p=>p.id)})),passIds:unassigned.map(e=>e.person.id)}};
}
