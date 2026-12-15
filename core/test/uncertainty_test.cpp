#include "ar_map/uncertainty.h"
#include <cmath>
#include <cstdlib>
#include <iostream>
#include <limits>
#include <random>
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
 // A perfectly correlated translation/rotation cancels at a fixed point.
 // Large intermediate products must not overflow when the result is finite.
 ar_cov6 cancel{};cancel.v[7]=1e300;cancel.v[35]=1e300;
 cancel.v[11]=cancel.v[31]=-1e300;
 ar_vec3 lever{1,0,0};ar_cov3 cancelled{};
 check(ar_cov_point(&lever,&cancel,&cancelled)==AR_OK);
 check(cancelled.v[4]>=0&&cancelled.v[4]<1e273);
 // Overflow must preserve the caller's output.
 ar_vec3 far{1e100,0,0};auto preserved=cancelled;
 check(ar_cov_point(&far,&cancel,&cancelled)==AR_RANGE);
 for(int i=0;i<9;++i)check(cancelled.v[i]==preserved.v[i]);
 // The adjoint must also handle nearly cancelling translation/rotation.
 // A correlation just beyond unity, within the documented PSD tolerance,
 // previously yielded a negative diagonal in direct A C A^T.
 ar_cov6 nearCancel{};nearCancel.v[7]=4;nearCancel.v[35]=1;
 nearCancel.v[11]=nearCancel.v[31]=2*(1+5e-14);
 check(ar_cov_validate(&nearCancel)==AR_OK);
 ar_cov6 transformed{};
 check(ar_cov_transform(&p,&nearCancel,&transformed)==AR_OK);
 check(transformed.v[7]>=0&&transformed.v[7]<1e-20);
 check(ar_cov_validate(&transformed)==AR_OK);
 // True positive small variance must survive cancellation.
 nearCancel.v[11]=nearCancel.v[31]=2*(1-1e-8);
 check(ar_cov_transform(&p,&nearCancel,&transformed)==AR_OK);
 check(std::abs(transformed.v[7]-8e-8)<1e-13);
 // Exact cancellation at extreme covariance scale, with representable output.
 ar_cov6 hugeCancel{};hugeCancel.v[7]=hugeCancel.v[35]=1e300;
 hugeCancel.v[11]=hugeCancel.v[31]=1e300;
 ar_pose shift{{1,0,0},{0,0,0,1}};
 check(ar_cov_transform(&shift,&hugeCancel,&transformed)==AR_OK);
 check(transformed.v[7]>=0&&transformed.v[7]<1e273);
 auto transformSaved=transformed;
 shift.t.x=1e100;
 check(ar_cov_transform(&shift,&hugeCancel,&transformed)==AR_RANGE);
 for(int i=0;i<36;++i)check(transformed.v[i]==transformSaved.v[i]);
 // Point ellipsoid: sorted radii, right-handed basis, reconstructed covariance.
 ar_cov3 ellCov{};ellCov.v[0]=1;ellCov.v[4]=9;ellCov.v[8]=4;ar_ellipsoid3 ell{};
 check(ar_cov_ellipsoid3(&ellCov,4,&ell)==AR_OK&&ell.numerical_rank==3);
 check(eq(ell.radii[0],6)&&eq(ell.radii[1],4)&&eq(ell.radii[2],2));
 std::mt19937 rng(92341);std::uniform_real_distribution<double> u(-1,1);
 for(int trial=0;trial<300;++trial){
  double gram[3][3]{};for(auto& row:gram)for(double& x:row)x=u(rng);
  ar_cov3 cov{};for(int i=0;i<3;++i)for(int j=0;j<3;++j)for(int k=0;k<3;++k)cov.v[i*3+j]+=gram[i][k]*gram[j][k];
  check(ar_cov_ellipsoid3(&cov,7.814727903251179,&ell)==AR_OK);
  check(ell.radii[0]>=ell.radii[1]&&ell.radii[1]>=ell.radii[2]);
  const auto& a=ell.axes;
  check(eq(a[0]*(a[4]*a[8]-a[5]*a[7])-a[1]*(a[3]*a[8]-a[5]*a[6])+a[2]*(a[3]*a[7]-a[4]*a[6]),1));
  for(int i=0;i<3;++i)for(int j=0;j<3;++j){
   double ortho=0,reconstructed=0;
   for(int k=0;k<3;++k){ortho+=a[k*3+i]*a[k*3+j];reconstructed+=a[i*3+k]*a[j*3+k]*ell.radii[k]*ell.radii[k]/7.814727903251179;}
   check(eq(ortho,double(i==j)));check(eq(reconstructed,cov.v[i*3+j]));
  }
 }
 ar_cov3 rankOne{};rankOne.v[0]=rankOne.v[1]=rankOne.v[3]=rankOne.v[4]=2;
 check(ar_cov_ellipsoid3(&rankOne,1,&ell)==AR_OK&&ell.numerical_rank==1&&eq(ell.radii[0],2)&&eq(ell.radii[1],0)&&eq(ell.radii[2],0));
 ar_cov3 knownZero{};check(ar_cov_ellipsoid3(&knownZero,1,&ell)==AR_OK&&ell.numerical_rank==0&&eq(ell.radii[0],0));
 ar_cov3 disparate{};disparate.v[0]=1e200;disparate.v[4]=1e-100;disparate.v[8]=1;
 check(ar_cov_ellipsoid3(&disparate,1,&ell)==AR_OK&&ell.numerical_rank==1&&ell.radii[2]>0);
 auto savedEll=ell;disparate.v[5]=disparate.v[7]=2e-50;
 check(ar_cov_ellipsoid3(&disparate,1,&ell)==AR_INVALID);
 check(ar_cov_ellipsoid3(&ellCov,0,&ell)==AR_INVALID);
 check(ar_cov_ellipsoid3(&ellCov,std::numeric_limits<double>::infinity(),&ell)==AR_INVALID);
 ar_cov3 huge{};huge.v[0]=std::numeric_limits<double>::max();
 // Finite radius even though variance*quantile would overflow.
 check(ar_cov_ellipsoid3(&huge,4,&ell)==AR_OK&&std::isfinite(ell.radii[0]));
 // Failure leaves previously returned axes and radii untouched.
 ell=savedEll;check(ar_cov_ellipsoid3(&disparate,1,&ell)==AR_INVALID);
 for(int i=0;i<3;++i)check(ell.radii[i]==savedEll.radii[i]);
 for(int i=0;i<9;++i)check(ell.axes[i]==savedEll.axes[i]);
 check(ell.numerical_rank==savedEll.numerical_rank);
 // Positive definite correlated innovation, analytic inverse of 2x2 block.
 c.v[1]=c.v[6]=.5;
 check(ar_cov_mahalanobis6(&c,r,&d)==AR_OK&&eq(d,13));
 // Rank-one PSD with a very small leading diagonal and nonzero cross term:
 // previous unpivoted LDL rejected this valid matrix.
 ar_cov6 singular{};const double v[6]{1e-7,1,0,0,0,0};
 for(int i=0;i<6;++i)for(int j=0;j<6;++j)singular.v[i*6+j]=v[i]*v[j];
 check(ar_cov_validate(&singular)==AR_OK);
 double rr[6]{2e-7,2,0,0,0,0};
 check(ar_cov_mahalanobis_projected6(&singular,rr,1,1e-10,&d)==AR_OK&&eq(d,4));
 rr[2]=.1;check(ar_cov_mahalanobis_projected6(&singular,rr,1,1e-5,&d)==AR_INVALID&&eq(d,4));
 rr[2]=0;check(ar_cov_mahalanobis_projected6(&singular,rr,2,1e-10,&d)==AR_INVALID&&eq(d,4));
 check(ar_cov_mahalanobis6(&singular,rr,&d)==AR_INVALID&&eq(d,4));
 ar_cov6 zero{};check(ar_cov_mahalanobis_projected6(&zero,rr,1,1,&d)==AR_INVALID);
 check(ar_cov_inverse(&p,&c,&out)==AR_OK&&ar_cov_transform(&inv,&c,&back)==AR_OK);
 for(int i=0;i<36;++i)check(eq(out.v[i],back.v[i]));
 // A polar/axial cross covariance changes sign under Unity reflection.
 ar_cov6 mix{};for(int i=0;i<6;++i)mix.v[7*i]=2;
 mix.v[3]=mix.v[18]=.7;
 check(ar_cov_convert_basis(AR_LOCAL,AR_UNITY,&mix,&out)==AR_OK&&eq(out.v[3],-.7));
 check(ar_cov_convert_basis(AR_UNITY,AR_LOCAL,&out,&back)==AR_OK);
 for(int i=0;i<36;++i)check(eq(mix.v[i],back.v[i]));
 // Eigen rank is independent of coordinate permutation and uniform scale.
 for(double scale:{1e-200,1.0,1e200}){
  ar_cov6 diag{};for(int i=0;i<5;++i)diag.v[7*i]=scale;
  double scaled[6]{std::sqrt(scale),std::sqrt(scale),0,0,0,0};
  check(ar_cov_mahalanobis_projected6(&diag,scaled,5,0,&d)==AR_OK&&eq(d,2));
  diag.v[35]=-scale*.01;check(ar_cov_validate(&diag)==AR_INVALID);
 }
 // A large unrelated variance must not hide negative or impossible small marginals.
 ar_cov6 disparate6{};disparate6.v[0]=1e100;disparate6.v[7]=-1e-100;
 check(ar_cov_validate(&disparate6)==AR_INVALID);
 disparate6.v[7]=1e-100;disparate6.v[1]=disparate6.v[6]=2;
 check(ar_cov_validate(&disparate6)==AR_INVALID);
 disparate6.v[1]=disparate6.v[6]=.5;
 check(ar_cov_validate(&disparate6)==AR_OK);
 disparate6.v[7]=0;disparate6.v[1]=disparate6.v[6]=1e-100;
 check(ar_cov_validate(&disparate6)==AR_INVALID);
 // Pairwise valid small correlations can jointly be indefinite, hidden by a large axis.
 ar_cov6 hidden{};hidden.v[0]=1e100;
 for(int i=1;i<=3;++i)hidden.v[i*7]=1e-100;
 for(int i=1;i<=3;++i)for(int j=i+1;j<=3;++j)hidden.v[i*6+j]=hidden.v[j*6+i]=-.75e-100;
 check(ar_cov_validate(&hidden)==AR_INVALID);
 for(int i=1;i<=3;++i)for(int j=i+1;j<=3;++j)hidden.v[i*6+j]=hidden.v[j*6+i]=-.25e-100;
 check(ar_cov_validate(&hidden)==AR_OK);
 hidden.v[1*6+2]=.25e-100;
 check(ar_cov_validate(&hidden)==AR_INVALID);
 // Perfectly correlated unit errors: composition variance 4, difference 0.
 ar_cov6 unit{};ar_cross6 crossCov{};for(int i=0;i<6;++i){unit.v[i*7]=1;crossCov.v[i*7]=1;}
 ar_pose identity{{0,0,0},{0,0,0,1}};
 check(ar_cov_compose_correlated(&identity,&unit,&unit,&crossCov,&out)==AR_OK);
 for(int i=0;i<36;++i)check(eq(out.v[i],4*unit.v[i]));
 check(ar_cov_innovation_correlated(&unit,&unit,&crossCov,&out)==AR_OK);
 for(double v:out.v)check(eq(v,0));
 // Independent cross block agrees with old ABI, including translation lever arm.
 crossCov={};check(ar_cov_compose_correlated(&p,&unit,&unit,&crossCov,&out)==AR_OK);
 check(ar_cov_compose_independent(&p,&unit,&unit,&back)==AR_OK);
 for(int i=0;i<36;++i)check(eq(out.v[i],back.v[i]));
 // Nonsymmetric cross block must contribute C + C^T.
 crossCov.v[1]=.5;check(ar_cov_innovation_correlated(&unit,&unit,&crossCov,&out)==AR_OK);
 check(eq(out.v[1],-.5)&&eq(out.v[6],-.5));
 auto saved=out;crossCov.v[1]=2;
 check(ar_cov_innovation_correlated(&unit,&unit,&crossCov,&out)==AR_INVALID);
 for(int i=0;i<36;++i)check(eq(out.v[i],saved.v[i]));
 // Extremely disparate scales cannot conceal an impossible correlation.
 ar_cov6 small{},large{};small.v[0]=1e-100;large.v[0]=1e100;crossCov={};crossCov.v[0]=2;
 check(ar_cov_innovation_correlated(&small,&large,&crossCov,&out)==AR_INVALID);
 crossCov={};crossCov.v[1]=1e-30;check(ar_cov_innovation_correlated(&small,&large,&crossCov,&out)==AR_INVALID);
 // CI must not reduce the covariance of identical correlated evidence.
 double ma[6]{1,2,3,0,0,0},mb[6]{3,4,5,0,0,0},mu[6]{};
 check(ar_cov_intersection6(ma,&unit,ma,&unit,.5,mu,&out)==AR_OK);
 for(int i=0;i<36;++i)check(eq(out.v[i],unit.v[i]));
 for(int i=0;i<6;++i)check(eq(mu[i],ma[i]));
 auto wide=unit;for(double& v:wide.v)v*=4;
 check(ar_cov_intersection6(ma,&unit,mb,&wide,.5,mu,&out)==AR_OK);
 check(eq(out.v[0],1.6)&&eq(mu[0],1.4)&&eq(mu[1],2.4));
 check(ar_cov_intersection6(ma,&unit,mb,&wide,0,mu,&out)==AR_OK&&eq(mu[0],3)&&eq(out.v[0],4));
 check(ar_cov_intersection6(ma,&unit,mb,&wide,1,mu,&out)==AR_OK&&eq(mu[0],1)&&eq(out.v[0],1));
 check(ar_cov_intersection6(ma,&unit,mb,&wide,-.1,mu,&out)==AR_INVALID&&eq(mu[0],1)&&eq(out.v[0],1));
 check(ar_cov_intersection6(ma,&zero,mb,&wide,.5,mu,&out)==AR_INVALID);
 // Non-diagonal estimates: CI invariant when exchanging inputs and weights.
 double reverse[6]{};check(ar_cov_intersection6(ma,&c,mb,&wide,.25,mu,&out)==AR_OK);
 check(ar_cov_intersection6(mb,&wide,ma,&c,.75,reverse,&back)==AR_OK);
 for(int i=0;i<6;++i)check(eq(mu[i],reverse[i]));
 for(int i=0;i<36;++i)check(eq(out.v[i],back.v[i]));
 // Local point covariance must rotate with pose, not simply add axes.
 ar_cov3 localCov{};localCov.v[0]=1;localCov.v[4]=4;localCov.v[8]=9;
 ar_cross63 posePoint{};ar_cov3 propagated{};ar_vec3 localPoint{1,0,0};
 const double half=std::sqrt(.5);ar_pose rotated{{2,0,0},{0,0,half,half}};
 check(ar_cov_point_correlated(&rotated,&localPoint,&zero,&localCov,&posePoint,&propagated)==AR_OK);
 check(eq(propagated.v[0],4)&&eq(propagated.v[4],1)&&eq(propagated.v[8],9));
 // Independent pose and local point: match fixed-parent-point result plus rotated covariance.
 ar_vec3 parentPoint{};check(ar_apply(&rotated,&localPoint,&parentPoint)==AR_OK);
 check(ar_cov_point(&parentPoint,&unit,&pt)==AR_OK);
 check(ar_cov_point_correlated(&rotated,&localPoint,&unit,&localCov,&posePoint,&propagated)==AR_OK);
 for(int i=0;i<9;++i)check(eq(propagated.v[i],pt.v[i]+(i==0?4:i==4?1:i==8?9:0)));
 // Shared translation uncertainty adds or cancels, never assume independence.
 ar_cov6 poseX{};poseX.v[0]=1;ar_cov3 localX{};localX.v[0]=1;
 posePoint.v[0]=1;check(ar_cov_point_correlated(&identity,&localPoint,&poseX,&localX,&posePoint,&propagated)==AR_OK&&eq(propagated.v[0],4));
 posePoint.v[0]=-1;check(ar_cov_point_correlated(&identity,&localPoint,&poseX,&localX,&posePoint,&propagated)==AR_OK&&eq(propagated.v[0],0));
 auto pointSaved=propagated;posePoint.v[0]=1.01;check(ar_cov_point_correlated(&identity,&localPoint,&poseX,&localX,&posePoint,&propagated)==AR_INVALID);
 for(int i=0;i<9;++i)check(eq(pointSaved.v[i],propagated.v[i]));
 posePoint={};localX.v[4]=-1e-100;check(ar_cov_point_correlated(&identity,&localPoint,&poseX,&localX,&posePoint,&propagated)==AR_INVALID);
 localX.v[4]=0;posePoint.v[1]=1e-20;check(ar_cov_point_correlated(&identity,&localPoint,&poseX,&localX,&posePoint,&propagated)==AR_INVALID);
 // Fixed-baseline drift: variance grows linearly for white diffusion,
 // quadratically for persistent bias; distance is total travelled path.
 ar_cov6 baseline{},bias{},qt{},qp{};ar_cross6 baselineBias{};
 baseline.v[0]=.04;bias.v[0]=.01;qt.v[0]=.002;qp.v[0]=.003;
 check(ar_cov_predict_drift6(&baseline,&bias,&baselineBias,&qt,&qp,0,0,&out)==AR_OK&&eq(out.v[0],.04));
 check(ar_cov_predict_drift6(&baseline,&bias,&baselineBias,&qt,&qp,10,5,&out)==AR_OK&&eq(out.v[0],1.075));
 check(ar_cov_predict_drift6(&baseline,&bias,&baselineBias,&qt,&qp,20,10,&out)==AR_OK&&eq(out.v[0],4.11));
 for(int i=1;i<36;++i)check(eq(out.v[i],0));
 // Known positive and negative baseline/bias correlation: 2tC term.
 baseline.v[0]=1;bias.v[0]=.25;baselineBias.v[0]=.5;
 check(ar_cov_predict_drift6(&baseline,&bias,&baselineBias,&zero,&zero,2,0,&out)==AR_OK&&eq(out.v[0],4));
 baselineBias.v[0]=-.5;
 check(ar_cov_predict_drift6(&baseline,&bias,&baselineBias,&zero,&zero,2,0,&out)==AR_OK&&eq(out.v[0],0));
 // Pure white diffusion is partition invariant; persistent bias is not
 // reinitialized by repeated calls. Compare independent half-intervals.
 baselineBias={};
 check(ar_cov_predict_drift6(&baseline,&zero,&baselineBias,&qt,&qp,4,2,&out)==AR_OK);
 check(ar_cov_predict_drift6(&out,&zero,&baselineBias,&qt,&qp,6,3,&out)==AR_OK);
 check(ar_cov_predict_drift6(&baseline,&zero,&baselineBias,&qt,&qp,10,5,&back)==AR_OK);
 for(int i=0;i<36;++i)check(eq(out.v[i],back.v[i]));
 auto driftSaved=out;
 baselineBias.v[0]=.51;
 check(ar_cov_predict_drift6(&baseline,&bias,&baselineBias,&qt,&qp,1,0,&out)==AR_INVALID);
 baselineBias={};auto negativeDensity=qt;negativeDensity.v[35]=-1e-100;
 check(ar_cov_predict_drift6(&baseline,&bias,&baselineBias,&negativeDensity,&qp,0,0,&out)==AR_INVALID);
 check(ar_cov_predict_drift6(&baseline,&bias,&baselineBias,&qt,&qp,-1,0,&out)==AR_INVALID);
 check(ar_cov_predict_drift6(&baseline,&bias,&baselineBias,&qt,&qp,0,1,&out)==AR_INVALID);
 check(ar_cov_predict_drift6(&baseline,&bias,&baselineBias,&qt,&qp,1,std::numeric_limits<double>::infinity(),&out)==AR_INVALID);
 check(ar_cov_predict_drift6(&baseline,&bias,&baselineBias,&qt,&qp,1e308,0,&out)==AR_RANGE);
 for(int i=0;i<36;++i)check(eq(out.v[i],driftSaved.v[i]));
 std::cout<<"uncertainty invariants passed\n";
}
