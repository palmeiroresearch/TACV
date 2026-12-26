"""Exploratory binary shift associated with hemorrhage, not a distance estimator."""
import numpy as np


def features(masks):
    ventricles,line,blood=masks.transpose(1,0,2,3)
    curves=[]
    displaced=[]
    for mid,vent in zip(line,ventricles):
        y=np.where(mid.any(axis=1))[0]
        if len(y)<42 or np.ptp(y)<60:
            continue
        x=np.array([np.median(np.where(mid[i])[0]) for i in y])
        n=max(6,len(y)//6)
        a,b=np.polyfit(np.r_[y[:n],y[-n:]],np.r_[x[:n],x[-n:]],1)
        curves.append(np.percentile(np.abs(x[n:-n]-a*y[n:-n]-b),85))
        if vent.sum()>=32:
            yy,xx=np.where(vent)
            displaced.append(abs(np.median(xx-a*yy-b)))
    if len(curves)<3 or len(displaced)<2:
        return None
    sides=blood.reshape(len(blood),192,2,96).sum(axis=(0,1,3))
    return np.array([np.median(curves),np.percentile(curves,90),np.median(displaced),
                     np.percentile(displaced,90),np.log1p(blood.mean()*1000),
                     np.log1p(abs(float(sides[0])-float(sides[1]))/blood.size*1000)])


def fit(x,y):
    """Ridge logistic regression on training predictions only."""
    from scipy.optimize import minimize
    x=np.stack(x)
    y=np.array(y,dtype=float)
    center=x.mean(0)
    scale=x.std(0).clip(.001)
    x=(x-center)/scale
    weights=np.where(y==1,.5/y.mean(),.5/(1-y.mean()))
    def objective(theta):
        logits=x@theta[1:]+theta[0]
        return (weights*(np.logaddexp(0,logits)-y*logits)).sum()+2*np.square(theta[1:]).sum()
    res=minimize(objective,np.zeros(x.shape[1]+1),method='BFGS')
    if not res.success:
        raise RuntimeError(res.message)
    return dict(center=center.tolist(),scale=scale.tolist(),weights=res.x.tolist(),threshold=.5)


def classify(masks,settings):
    x=features(masks)
    if x is None:
        return None
    x=(x-settings['center'])/settings['scale']
    w=settings['weights']
    score=np.clip(x@w[1:]+w[0],-50,50)
    return bool(1/(1+np.exp(-score))>=settings['threshold'])


def masks(scores,thresholds,stroke):
    mask=scores>np.asarray(thresholds)[None,:,None,None]
    if stroke:
        both=mask[:,1]&mask[:,2]
        mask[:,1]&=~both
        mask[:,2]&=~both
        mask[:,0]|=mask[:,1]|mask[:,2]
    return mask
