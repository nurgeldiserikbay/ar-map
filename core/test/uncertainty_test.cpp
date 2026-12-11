#include "ar_map/uncertainty.h"
#include <cmath>
#include <cstdlib>
#include <iostream>
#include <limits>
void check(bool b){if(!b){std::cerr<<"uncertainty invariant failed\n";std::exit(1);}}
bool eq(double a,double b){return std::abs(a-b)<1e-9;}
int main(){
 ar_cov6 c{},out{},back{};ar_cov3 pt{};
 check(ar_cov_validate(&c)==AR_OK);
 for(int i=0;i<6;++i)c.v[i*6+i]=1;
 ar_pose p{{2,0,0},{0,0,0,1}},inv{};
 check(ar_cov_transform(&p,&c,&out)==AR_OK);
 check(eq(out.v[7],5)&&eq(out.v[14],5)&&eq(out.v[11],-2)&&eq(out.v[16],2));
 check(ar_inverse(&p,&inv)==AR_OK&&ar_cov_transform(&inv,&out,&back)==AR_OK);
 for(int i=0;i<36;++i)check(eq(c.v[i],back.v[i]));
 ar_vec3 x{2,0,0};check(ar_cov_point(&x,&c,&pt)==AR_OK);
 check(eq(pt.v[0],1)&&eq(pt.v[4],5)&&eq(pt.v[8],5));
 check(ar_cov_compose_independent(&p,&c,&c,&out)==AR_OK&&eq(out.v[7],6));
 double r[6]{1,2,3,0,0,0},d=-1;
 check(ar_cov_mahalanobis6(&c,r,&d)==AR_OK&&eq(d,14));
 auto bad=c;bad.v[1]=2;check(ar_cov_validate(&bad)==AR_INVALID);
 bad.v[6]=2;check(ar_cov_validate(&bad)==AR_INVALID);
 bad=c;bad.v[0]=std::numeric_limits<double>::quiet_NaN();check(ar_cov_validate(&bad)==AR_INVALID);
 bad={};bad.v[0]=1;check(ar_cov_validate(&bad)==AR_OK);
 check(ar_cov_mahalanobis6(&bad,r,&d)==AR_INVALID&&eq(d,14));
 auto sentinel=out;check(ar_cov_transform(nullptr,&c,&out)==AR_INVALID);
 for(int i=0;i<36;++i)check(eq(out.v[i],sentinel.v[i]));
 // Positive definite correlated innovation, analytic inverse of 2x2 block.
 c.v[1]=c.v[6]=.5;
 check(ar_cov_mahalanobis6(&c,r,&d)==AR_OK&&eq(d,13));
 std::cout<<"uncertainty invariants passed\n";
}
