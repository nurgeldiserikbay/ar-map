#include "ar_map/uncertainty.h"
#include <algorithm>
#include <cmath>
#include <limits>
namespace {
using M=ar_cov6;
// Symmetric Jacobi eigensolver, scaled before arithmetic. Fixed dimension,
// bounded iterations, no dependency or pivot-order sensitivity.
template<int N> struct Eigen{double v[N][N]{},lambda[N]{},positive[N]{},scale{};int rank{};};
using Spectrum=Eigen<6>;
constexpr double rankTol=1e-12;
template<int N> bool spectral(const double* data,Eigen<N>& e){
 for(int i=0;i<N*N;++i){const double x=data[i];if(!std::isfinite(x))return false;e.scale=std::max(e.scale,std::abs(x));}
 for(int i=0;i<N;++i)e.v[i][i]=1;
 if(e.scale==0)return true;
 double a[N][N]{};
 for(int i=0;i<N;++i)for(int j=0;j<N;++j){
  const double x=data[i*N+j]/e.scale,y=data[j*N+i]/e.scale;
  if(std::abs(x-y)>rankTol)return false;
  a[i][j]=.5*(x+y);
 }
 bool converged=false;
 for(int iteration=0;iteration<32*N*N;++iteration){
  int p=0,q=1;double largest=0;
  for(int i=0;i<N;++i)for(int j=i+1;j<N;++j)if(std::abs(a[i][j])>largest){largest=std::abs(a[i][j]);p=i;q=j;}
  if(largest<=8*std::numeric_limits<double>::epsilon()){converged=true;break;}
  const double pp=a[p][p],qq=a[q][q],pq=a[p][q];
  const double angle=.5*std::atan2(2*pq,qq-pp),cs=std::cos(angle),sn=std::sin(angle);
  for(int i=0;i<N;++i)if(i!=p&&i!=q){
   const double x=a[i][p],y=a[i][q];
   a[i][p]=a[p][i]=cs*x-sn*y;a[i][q]=a[q][i]=sn*x+cs*y;
  }
  a[p][p]=cs*cs*pp-2*cs*sn*pq+sn*sn*qq;
  a[q][q]=sn*sn*pp+2*cs*sn*pq+cs*cs*qq;
  a[p][q]=a[q][p]=0;
  for(int i=0;i<N;++i){const double x=e.v[i][p],y=e.v[i][q];e.v[i][p]=cs*x-sn*y;e.v[i][q]=sn*x+cs*y;}
 }
 if(!converged)return false;
 for(int i=0;i<N;++i){
  if(!std::isfinite(a[i][i])||a[i][i]<-rankTol)return false;
  e.positive[i]=std::max(0.0,a[i][i]);
  e.lambda[i]=a[i][i]>rankTol?a[i][i]:0;
  if(e.lambda[i]>0)++e.rank;
 }
 return true;
}
bool spectrum(const M& c,Spectrum& e){
 // A global eigenvalue tolerance must not hide impossible marginal variances
 // or correlations between axes with very different physical scales.
 double sd[6]{},normalized[36]{};
 for(int i=0;i<6;++i){
  const double v=c.v[i*6+i];if(!std::isfinite(v)||v<0)return false;
  sd[i]=std::sqrt(v);
 }
 for(int i=0;i<6;++i)for(int j=0;j<6;++j){
  const double v=c.v[i*6+j];if(!std::isfinite(v))return false;
  if(sd[i]==0||sd[j]==0){if(v!=0)return false;continue;}
  const double rho=(v/std::max(sd[i],sd[j]))/std::min(sd[i],sd[j]);
  if(!std::isfinite(rho)||std::abs(rho)>1+rankTol)return false;
  normalized[i*6+j]=rho;
 }
 // Pairwise bounds alone do not establish positive semidefiniteness.
 Spectrum correlation{};
 return spectral<6>(normalized,correlation)&&spectral<6>(c.v,e);
}
bool psd(const M& c){Spectrum e{};return spectrum(c,e);}
ar_status distance(const M& c,const double r[6],int rank,double nullTol,double& value){
 if(rank<1||rank>6||!std::isfinite(nullTol)||nullTol<0)return AR_INVALID;
 for(int i=0;i<6;++i)if(!std::isfinite(r[i]))return AR_INVALID;
 Spectrum e{};if(!spectrum(c,e)||e.rank!=rank)return AR_INVALID;
 double score=0,orthogonal=0;
 for(int i=0;i<6;++i){
  double projection=0;
  for(int j=0;j<6;++j)projection+=e.v[j][i]*r[j];
  if(!std::isfinite(projection))return AR_RANGE;
  if(e.lambda[i]==0){orthogonal=std::hypot(orthogonal,projection);continue;}
  const double z=(projection/std::sqrt(e.scale))/std::sqrt(e.lambda[i]);
  score+=z*z;
 }
 if(!std::isfinite(score)||!std::isfinite(orthogonal))return AR_RANGE;
 if(orthogonal>nullTol)return AR_INVALID;
 value=score;return AR_OK;
}
void skew(ar_vec3 p,double (&s)[3][3]){
 s[0][0]=0;s[0][1]=-p.z;s[0][2]=p.y;
 s[1][0]=p.z;s[1][1]=0;s[1][2]=-p.x;
 s[2][0]=-p.y;s[2][1]=p.x;s[2][2]=0;
}
bool adj(const ar_pose& p,double (&a)[6][6]){
 ar_pose rotation=p;rotation.t={0,0,0};
 if(!std::isfinite(p.t.x)||!std::isfinite(p.t.y)||!std::isfinite(p.t.z))return false;
 double r[3][3]{},s[3][3]{};skew(p.t,s);
 for(int j=0;j<3;++j){
   ar_vec3 e{double(j==0),double(j==1),double(j==2)},v{};
   if(ar_apply(&rotation,&e,&v)!=AR_OK)return false;
   r[0][j]=v.x;r[1][j]=v.y;r[2][j]=v.z;
 }
 for(int i=0;i<3;++i)for(int j=0;j<3;++j){
   a[i][j]=a[i+3][j+3]=r[i][j];
   for(int k=0;k<3;++k)a[i][j+3]+=s[i][k]*r[k][j];
 }
 return true;
}
M propagate(const double (&a)[6][6],const M& c){
 M r{};double ac[6][6]{};
 for(int i=0;i<6;++i)for(int j=0;j<6;++j)for(int k=0;k<6;++k)ac[i][j]+=a[i][k]*c.v[k*6+j];
 for(int i=0;i<6;++i)for(int j=i;j<6;++j){
   double v=0;for(int k=0;k<6;++k)v+=ac[i][k]*a[j][k];
   r.v[i*6+j]=r.v[j*6+i]=v;
 }
 return r;
}
// Validate the complete joint covariance, not just its marginals.
// Diagonal equilibration prevents a large variance hiding invalid small modes.
bool joint(const M& a,const M& b,const ar_cross6& crossCov,Eigen<12>& eig,double (&sd)[12]){
 double block[144]{};
 for(int i=0;i<6;++i)for(int j=0;j<6;++j){
  block[i*12+j]=a.v[i*6+j];block[(i+6)*12+j+6]=b.v[i*6+j];
  block[i*12+j+6]=block[(j+6)*12+i]=crossCov.v[i*6+j];
 }
 for(int i=0;i<12;++i){
  const double v=block[i*12+i];if(!std::isfinite(v)||v<0)return false;
  sd[i]=std::sqrt(v);
 }
 double normalized[144]{};
 for(int i=0;i<12;++i)for(int j=0;j<12;++j){
  const double v=block[i*12+j];if(!std::isfinite(v))return false;
  if(sd[i]==0||sd[j]==0){if(v!=0)return false;continue;}
  const double rho=(v/std::max(sd[i],sd[j]))/std::min(sd[i],sd[j]);
  if(!std::isfinite(rho)||std::abs(rho)>1+rankTol)return false;
  normalized[i*12+j]=rho;
 }
 return spectral<12>(normalized,eig);
}
// Gram propagation H Sigma H^T; avoid subtraction of nearly equal large
// covariance terms. Preserve all positive eigenvalues, including small modes.
template<int Rows> ar_status joint_gram(const M& a,const M& b,const ar_cross6& crossCov,const double (&h)[Rows][12],double* result){
 Eigen<12> eig{};double sd[12]{};
 if(!joint(a,b,crossCov,eig,sd))return AR_INVALID;
 double g[Rows][12]{};
 for(int i=0;i<Rows;++i)for(int k=0;k<12;++k){
  double sum=0;
  for(int j=0;j<12;++j)sum+=h[i][j]*(sd[j]*eig.v[j][k]);
  g[i][k]=sum*std::sqrt(eig.scale*eig.positive[k]);
  if(!std::isfinite(g[i][k]))return AR_RANGE;
 }
 for(int i=0;i<Rows;++i)for(int j=i;j<Rows;++j){
  double sum=0;for(int k=0;k<12;++k)sum+=g[i][k]*g[j][k];
  if(!std::isfinite(sum))return AR_RANGE;
  result[i*Rows+j]=result[j*Rows+i]=sum;
 }
 Eigen<Rows> checked{};return spectral<Rows>(result,checked)?AR_OK:AR_RANGE;
}
ar_status joint_propagate(const M& a,const M& b,const ar_cross6& crossCov,const double (&h)[6][12],M& result){
 return joint_gram(a,b,crossCov,h,result.v);
}
// Spectral inverse scaled to a caller's common information unit.
bool information(const Spectrum& e,double unit,M& out){
 if(e.rank!=6||!(unit>0))return false;
 const double scale=unit/e.scale;
 for(int i=0;i<6;++i)for(int j=i;j<6;++j){
  double sum=0;for(int k=0;k<6;++k)sum+=e.v[i][k]*e.v[j][k]*(scale/e.lambda[k]);
  if(!std::isfinite(sum))return false;
  out.v[i*6+j]=out.v[j*6+i]=sum;
 }
 return true;
}

}
extern "C" {
ar_status ar_cov_validate(const ar_cov6* c){return c&&psd(*c)?AR_OK:AR_INVALID;}
ar_status ar_cov_transform(const ar_pose* p,const ar_cov6* c,ar_cov6* out){
 if(!p||!c||!out||!psd(*c))return AR_INVALID;
 double a[6][6]{};if(!adj(*p,a))return AR_INVALID;
 // Factor the equilibrated covariance before applying the adjoint. This
 // avoids subtracting large nearly equal terms in A C A^T.
 double h[6][12]{};
 for(int i=0;i<6;++i)for(int j=0;j<6;++j)h[i][j]=a[i][j];
 const M zero{};const ar_cross6 independent{};
 M r{};const auto status=joint_gram(*c,zero,independent,h,r.v);
 if(status!=AR_OK)return status;
 if(!psd(r))return AR_RANGE;
 *out=r;return AR_OK;
}
ar_status ar_cov_compose_independent(const ar_pose* a,const ar_cov6* ca,const ar_cov6* cb,ar_cov6* out){
 if(!ca||!out||!psd(*ca))return AR_INVALID;
 M r{};auto status=ar_cov_transform(a,cb,&r);if(status!=AR_OK)return status;
 for(int i=0;i<36;++i)r.v[i]+=ca->v[i];
 if(!psd(r))return AR_RANGE;
 *out=r;return AR_OK;
}
ar_status ar_cov_point(const ar_vec3* p,const ar_cov6* c,ar_cov3* out){
 if(!p||!c||!out||!psd(*c)||!std::isfinite(p->x)||!std::isfinite(p->y)||!std::isfinite(p->z))return AR_INVALID;
 double s[3][3]{},j[3][6]{};skew(*p,s);
 for(int i=0;i<3;++i){j[i][i]=1;for(int k=0;k<3;++k)j[i][k+3]=-s[i][k];}
 // Reuse the validated Gram kernel rather than subtracting large nearly
 // equal terms in J C J^T. The fixed point has no independent uncertainty.
 double h[3][12]{};
 for(int i=0;i<3;++i)for(int k=0;k<6;++k)h[i][k]=j[i][k];
 const M zero{};const ar_cross6 independent{};
 ar_cov3 r{};
 const auto status=joint_gram(*c,zero,independent,h,r.v);
 if(status==AR_OK)*out=r;
 return status;
}
ar_status ar_cov_ellipsoid3(const ar_cov3* covariance,double squared_radius,ar_ellipsoid3* out){
 if(!covariance||!out||!std::isfinite(squared_radius)||squared_radius<=0)return AR_INVALID;
 // Validate in correlation units as well as native units; a large variance
 // must not conceal an impossible correlation in small axes.
 double sd[3]{},normalized[9]{};
 for(int i=0;i<3;++i){
  const double v=covariance->v[i*3+i];if(!std::isfinite(v)||v<0)return AR_INVALID;
  sd[i]=std::sqrt(v);
 }
 for(int i=0;i<3;++i)for(int j=0;j<3;++j){
  const double v=covariance->v[i*3+j];if(!std::isfinite(v))return AR_INVALID;
  if(sd[i]==0||sd[j]==0){if(v!=0)return AR_INVALID;continue;}
  const double rho=(v/std::max(sd[i],sd[j]))/std::min(sd[i],sd[j]);
  if(!std::isfinite(rho)||std::abs(rho)>1+rankTol)return AR_INVALID;
  normalized[i*3+j]=rho;
 }
 Eigen<3> valid{},e{};
 if(!spectral<3>(normalized,valid)||!spectral<3>(covariance->v,e))return AR_INVALID;
 int order[3]{0,1,2};
 std::stable_sort(order,order+3,[&](int a,int b){return e.positive[a]>e.positive[b];});
 ar_ellipsoid3 result{};result.numerical_rank=static_cast<uint32_t>(e.rank);
 for(int i=0;i<3;++i){
  const int k=order[i];
  // Square roots before multiplying avoid unnecessary overflow of variance
  // times quantile. A nonrepresentable positive radius is a range error.
  const double radius=(std::sqrt(e.scale)*std::sqrt(e.positive[k]))*std::sqrt(squared_radius);
  if(!std::isfinite(radius)||(e.positive[k]>0&&radius==0))return AR_RANGE;
  result.radii[i]=radius;
  int pivot=0;for(int j=1;j<3;++j)if(std::abs(e.v[j][k])>std::abs(e.v[pivot][k]))pivot=j;
  const double sign=e.v[pivot][k]<0?-1:1;
  for(int j=0;j<3;++j)result.axes[j*3+i]=sign*e.v[j][k];
 }
 const auto& a=result.axes;
 const double determinant=a[0]*(a[4]*a[8]-a[5]*a[7])-a[1]*(a[3]*a[8]-a[5]*a[6])+a[2]*(a[3]*a[7]-a[4]*a[6]);
 if(determinant<0)for(int j=0;j<3;++j)result.axes[j*3+2]=-result.axes[j*3+2];
 *out=result;return AR_OK;
}
ar_status ar_cov_point_correlated(const ar_pose* pose,const ar_vec3* local,const ar_cov6* pc,const ar_cov3* lc,const ar_cross63* crossCov,ar_cov3* out){
 if(!pose||!local||!pc||!lc||!crossCov||!out)return AR_INVALID;
 ar_vec3 parent{};const auto status=ar_apply(pose,local,&parent);if(status!=AR_OK)return status;
 double ad[6][6]{},s[3][3]{},h[3][12]{};
 if(!adj(*pose,ad))return AR_INVALID;
 skew(parent,s);
 // H=[I,-[parent_point]x,R,0]. Pad local point to reuse joint PSD kernel.
 M point{};ar_cross6 cross{};
 for(int i=0;i<3;++i){h[i][i]=1;for(int j=0;j<3;++j){h[i][j+3]=-s[i][j];h[i][j+6]=ad[i][j];point.v[i*6+j]=lc->v[i*3+j];}}
 for(int i=0;i<6;++i)for(int j=0;j<3;++j)cross.v[i*6+j]=crossCov->v[i*3+j];
 ar_cov3 result{};const auto rc=joint_gram(*pc,point,cross,h,result.v);
 if(rc==AR_OK)*out=result;return rc;
}
ar_status ar_cov_mahalanobis6(const ar_cov6* c,const double r[6],double* out){
 if(!c||!r||!out)return AR_INVALID;
 double score{};const auto status=distance(*c,r,6,0,score);
 if(status==AR_OK)*out=score;
 return status;
}
ar_status ar_cov_mahalanobis_projected6(const ar_cov6* c,const double r[6],uint32_t expected_rank,double nullspace_tol,double* out){
 if(!c||!r||!out||expected_rank<1||expected_rank>6)return AR_INVALID;
 double score{};const auto status=distance(*c,r,static_cast<int>(expected_rank),nullspace_tol,score);
 if(status==AR_OK)*out=score;
 return status;
}
ar_status ar_cov_inverse(const ar_pose* pose,const ar_cov6* c,ar_cov6* out){
 if(!pose||!c||!out)return AR_INVALID;
 ar_pose inv{};const auto status=ar_inverse(pose,&inv);
 if(status!=AR_OK)return status;
 // Minus sign on inverse perturbation cancels in covariance.
 return ar_cov_transform(&inv,c,out);
}
ar_status ar_cov_convert_basis(ar_basis from,ar_basis to,const ar_cov6* c,ar_cov6* out){
 if(!c||!out||!psd(*c))return AR_INVALID;
 double b[3][3]{},a[6][6]{};
 for(int j=0;j<3;++j){
  ar_vec3 axis{double(j==0),double(j==1),double(j==2)},v{};
  if(ar_convert_point(from,to,&axis,&v)!=AR_OK)return AR_INVALID;
  b[0][j]=v.x;b[1][j]=v.y;b[2][j]=v.z;
 }
 const double determinant=b[0][0]*(b[1][1]*b[2][2]-b[1][2]*b[2][1])-b[0][1]*(b[1][0]*b[2][2]-b[1][2]*b[2][0])+b[0][2]*(b[1][0]*b[2][1]-b[1][1]*b[2][0]);
 for(int i=0;i<3;++i)for(int j=0;j<3;++j){a[i][j]=b[i][j];a[i+3][j+3]=determinant*b[i][j];}
 const auto result=propagate(a,*c);if(!psd(result))return AR_RANGE;
 *out=result;return AR_OK;
}
ar_status ar_cov_compose_correlated(const ar_pose* a,const ar_cov6* ca,const ar_cov6* cb,const ar_cross6* crossCov,ar_cov6* out){
 if(!a||!ca||!cb||!crossCov||!out)return AR_INVALID;
 double ad[6][6]{},h[6][12]{};
 if(!adj(*a,ad))return AR_INVALID;
 for(int i=0;i<6;++i){h[i][i]=1;for(int j=0;j<6;++j)h[i][j+6]=ad[i][j];}
 M r{};const auto status=joint_propagate(*ca,*cb,*crossCov,h,r);
 if(status==AR_OK)*out=r;
 return status;
}
ar_status ar_cov_innovation_correlated(const ar_cov6* a,const ar_cov6* b,const ar_cross6* crossCov,ar_cov6* out){
 if(!a||!b||!crossCov||!out)return AR_INVALID;
 double h[6][12]{};
 for(int i=0;i<6;++i){h[i][i]=1;h[i][i+6]=-1;}
 M r{};const auto status=joint_propagate(*a,*b,*crossCov,h,r);
 if(status==AR_OK)*out=r;
 return status;
}
ar_status ar_cov_predict_drift6(const ar_cov6* baseline,const ar_cov6* bias,const ar_cross6* crossCov,const ar_cov6* qt,const ar_cov6* qp,double elapsed,double path,ar_cov6* out){
 if(!baseline||!bias||!crossCov||!qt||!qp||!out||!std::isfinite(elapsed)||!std::isfinite(path)||elapsed<0||path<0||(elapsed==0&&path>0))return AR_INVALID;
 // From the original baseline: H=[I,tI] captures persistent bias, including
 // its known correlation with the baseline. Independent white diffusion is
 // Hq=[sqrt(t)I,sqrt(path)I], not a fresh bias on each frame.
 double h[6][12]{},hq[6][12]{};
 const double st=std::sqrt(elapsed),sp=std::sqrt(path);
 for(int i=0;i<6;++i){h[i][i]=1;h[i][i+6]=elapsed;hq[i][i]=st;hq[i][i+6]=sp;}
 M drift{},diffusion{},result{};const ar_cross6 independent{};
 const auto a=joint_propagate(*baseline,*bias,*crossCov,h,drift);
 if(a!=AR_OK)return a;
 const auto b=joint_propagate(*qt,*qp,independent,hq,diffusion);
 if(b!=AR_OK)return b;
 for(int i=0;i<36;++i){result.v[i]=drift.v[i]+diffusion.v[i];if(!std::isfinite(result.v[i]))return AR_RANGE;}
 if(!psd(result))return AR_RANGE;
 *out=result;return AR_OK;
}
ar_status ar_cov_intersection6(const double ma[6],const ar_cov6* ca,const double mb[6],const ar_cov6* cb,double weight,double mean_out[6],ar_cov6* cov_out){
 if(!ma||!mb||!ca||!cb||!mean_out||!cov_out||!std::isfinite(weight)||weight<0||weight>1)return AR_INVALID;
 for(int i=0;i<6;++i)if(!std::isfinite(ma[i])||!std::isfinite(mb[i]))return AR_INVALID;
 Spectrum a{},b{};
 if(!spectrum(*ca,a)||!spectrum(*cb,b)||a.rank!=6||b.rank!=6)return AR_INVALID;
 double mean[6]{};M cov{};
 if(weight==0||weight==1){
  cov=weight==1?*ca:*cb;for(int i=0;i<6;++i)mean[i]=weight==1?ma[i]:mb[i];
 }else{
  const double unit=std::min(a.scale,b.scale);
  M ia{},ib{},combined{};
  if(!information(a,unit,ia)||!information(b,unit,ib))return AR_RANGE;
  for(int i=0;i<36;++i)combined.v[i]=weight*ia.v[i]+(1-weight)*ib.v[i];
  Spectrum e{};M inv{};
  if(!spectrum(combined,e)||!information(e,1,inv))return AR_RANGE;
  // Mean uses the same scaled information matrices; no covariance/mean
  // unit mismatch. Center at A to avoid cancellation for equal estimates.
  double delta[6]{},rhs[6]{};
  for(int i=0;i<6;++i){delta[i]=mb[i]-ma[i];if(!std::isfinite(delta[i]))return AR_RANGE;}
  for(int i=0;i<6;++i)for(int j=0;j<6;++j)rhs[i]+=(1-weight)*ib.v[i*6+j]*delta[j];
  for(int i=0;i<6;++i){
   double correction=0;for(int j=0;j<6;++j)correction+=inv.v[i*6+j]*rhs[j];
   mean[i]=ma[i]+correction;if(!std::isfinite(mean[i]))return AR_RANGE;
  }
  for(int i=0;i<36;++i)cov.v[i]=inv.v[i]*unit;
  Spectrum checked{};if(!spectrum(cov,checked)||checked.rank!=6)return AR_RANGE;
 }
 for(int i=0;i<6;++i)mean_out[i]=mean[i];
 *cov_out=cov;return AR_OK;
}
}
