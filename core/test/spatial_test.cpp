#include "ar_map/spatial.h"
#include <cmath>
#include <cstdlib>
#include <iostream>
#include <limits>
#include <random>
void check(bool b){if(!b){std::cerr<<"spatial invariant failed\n";std::exit(1);}}
bool eq(ar_vec3 a,ar_vec3 b,double e=1e-9){return std::hypot(std::hypot(a.x-b.x,a.y-b.y),a.z-b.z)<=e;}
int main(){
 check(ar_abi_version()==1);
 ar_vec3 v{1,2,3},r{},s{};double k=std::sqrt(.5);
 ar_pose p{{1,2,3},{0,k,0,k}},q{},i{},c{};
 check(ar_convert_point(AR_LOCAL,AR_ENU,&v,&r)==AR_OK&&eq(r,{1,-3,2}));
 check(ar_convert_point(AR_ENU,AR_LOCAL,&r,&s)==AR_OK&&eq(v,s));
 check(ar_convert_point(AR_LOCAL,AR_UNITY,&v,&r)==AR_OK&&eq(r,{1,2,-3}));
 ar_vec3 x{1,0,0};check(ar_apply(&p,&x,&r)==AR_OK&&eq(r,{1,2,2}));
 check(ar_convert_pose(AR_LOCAL,AR_ENU,&p,&q)==AR_OK&&std::abs(q.q.z-k)<1e-12);
 check(ar_convert_pose(AR_LOCAL,AR_UNITY,&p,&q)==AR_OK&&std::abs(q.q.y+k)<1e-12);
 check(ar_lla_to_ecef(0,0,0,&r)==AR_OK&&eq(r,{6378137,0,0},1e-6));
 check(ar_lla_to_ecef(90,0,0,&r)==AR_OK&&eq(r,{0,0,6356752.314245179},1e-6));
 for(double lat:{-90.,-89.999,0.,45.,89.999,90.})for(double lon:{-180.,0.,76.,180.}){
 check(ar_lla_to_ecef(lat,lon,10,&r)==AR_OK);
 check(ar_ecef_to_enu(lat,lon,0,&r,&s)==AR_OK&&eq(s,{0,0,10},1e-8));}
 std::mt19937 gen(42);std::uniform_real_distribution<double> d(-10,10);
 for(int j=0;j<500;++j){
 ar_quat z{d(gen),d(gen),d(gen),d(gen)};double n=std::hypot(std::hypot(z.x,z.y),std::hypot(z.z,z.w));z={z.x/n,z.y/n,z.z/n,z.w/n};
 p={{d(gen),d(gen),d(gen)},z};v={d(gen),d(gen),d(gen)};
 check(ar_inverse(&p,&i)==AR_OK&&ar_compose(&p,&i,&c)==AR_OK);
 check(ar_apply(&c,&v,&r)==AR_OK&&eq(r,v));
 auto neg=p;neg.q={-z.x,-z.y,-z.z,-z.w};check(ar_apply(&p,&v,&r)==AR_OK&&ar_apply(&neg,&v,&s)==AR_OK&&eq(r,s));
 for(auto a:{AR_LOCAL,AR_ENU,AR_UNITY})for(auto b:{AR_LOCAL,AR_ENU,AR_UNITY}){
 ar_vec3 lhs{},rhs{},w{};check(ar_convert_pose(a,b,&p,&q)==AR_OK);
 check(ar_apply(&p,&v,&r)==AR_OK&&ar_convert_point(a,b,&r,&lhs)==AR_OK);
 check(ar_convert_point(a,b,&v,&w)==AR_OK&&ar_apply(&q,&w,&rhs)==AR_OK&&eq(lhs,rhs));
 }}
 r={7,8,9};p.q={0,0,0,0};check(ar_apply(&p,&v,&r)==AR_INVALID&&eq(r,{7,8,9}));
 check(ar_lla_to_ecef(91,0,0,&r)==AR_INVALID&&eq(r,{7,8,9}));
 v.x=std::numeric_limits<double>::quiet_NaN();check(ar_convert_point(AR_LOCAL,AR_ENU,&v,&r)==AR_INVALID);
 check(ar_inverse(nullptr,&q)==AR_INVALID);
 std::cout<<"spatial invariants passed\n";
}
