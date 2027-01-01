---
title: "三角恒等变换：从入门到入土"
date: 2026-12-31
tag: 数学
summary: 从单位圆与诱导公式出发，一路走到和差、倍角、辅助角、和差化积与条件恒等式。每个公式尽量讲清来路，配典型例题、36 道分层习题（含 12 道压轴硬题）和详细解析。
---

三角恒等变换最吓人的地方，是看起来有几十个公式。真正有用的其实只有几条主线：**角不一样，就把角凑成一样；名字不一样，就把名字统一；次数太高，就把次数降下来；结构太散，就因式分解或合成一个三角函数。**

这篇按“入门 → 进阶 → 入土”排。入门先把定义和符号练稳，进阶掌握最常用的变形工具，入土处理高次、条件和综合题。公式不要求一口气背完，先知道它是从哪里来的、什么时候该想到它。

> 以下角的单位默认是弧度，写度数时会带上“°”。一切恒等式都在两边都有意义的角上成立；遇到正切，先留意它的定义域。$\sin^2\alpha$ 表示 $(\sin\alpha)^2$，不是 $\sin(\alpha^2)$。

## 入门篇 · 地基：单位圆、同角关系、诱导公式、和差角

### 1.1 先回到单位圆

在半径为 $1$、圆心在原点的圆上，从正半轴开始逆时针转过角 $\theta$，到达点 $P$，规定

$$
P=(\cos\theta,\ \sin\theta).
$$

于是 $\cos\theta$ 是横坐标，$\sin\theta$ 是纵坐标；当横坐标不为零时，

$$
\tan\theta=\frac{\sin\theta}{\cos\theta}.
$$

正切的“正负”不能只看正弦，也不能只看余弦。四个象限的符号如下：

| 象限 | $\sin\theta$ | $\cos\theta$ | $\tan\theta$ |
| :--- | :---: | :---: | :---: |
| 第一象限 | $+$ | $+$ | $+$ |
| 第二象限 | $+$ | $-$ | $-$ |
| 第三象限 | $-$ | $-$ | $+$ |
| 第四象限 | $-$ | $+$ | $-$ |

常用特殊角的值要熟到不必现场画图：

| $\theta$ | $0$ | $\dfrac{\pi}{6}$ | $\dfrac{\pi}{4}$ | $\dfrac{\pi}{3}$ | $\dfrac{\pi}{2}$ |
| :--- | :---: | :---: | :---: | :---: | :---: |
| $\sin\theta$ | $0$ | $\dfrac12$ | $\dfrac{\sqrt2}{2}$ | $\dfrac{\sqrt3}{2}$ | $1$ |
| $\cos\theta$ | $1$ | $\dfrac{\sqrt3}{2}$ | $\dfrac{\sqrt2}{2}$ | $\dfrac12$ | $0$ |
| $\tan\theta$ | $0$ | $\dfrac{\sqrt3}{3}$ | $1$ | $\sqrt3$ | 不存在 |

### 1.2 同角三角函数的基本关系

单位圆上的点满足 $x^2+y^2=1$，代入坐标就是第一条定理：

$$
\sin^2\alpha+\cos^2\alpha=1.
$$

再配上定义 $\tan\alpha=\dfrac{\sin\alpha}{\cos\alpha}$，就是同角关系的全部核心：

$$
\sin^2\alpha+\cos^2\alpha=1,\qquad
\tan\alpha=\frac{\sin\alpha}{\cos\alpha}\quad(\cos\alpha\ne0).
$$

把第一条式子两边同时除以 $\cos^2\alpha$，可以得到 $1+\tan^2\alpha=\sec^2\alpha$；除以 $\sin^2\alpha$，可以得到 $1+\cot^2\alpha=\csc^2\alpha$。这里 $\sec\alpha=\frac1{\cos\alpha}$、$\csc\alpha=\frac1{\sin\alpha}$，如果你的教材不要求，可以先跳过。

**这一组式子的用法是“知一求二”。** 已知一个三角函数值，就能求出另外两个的绝对值；到底取正还是取负，由角所在象限决定。

**例 1** 已知 $\sin\alpha=\dfrac35$，且 $\alpha\in\left(\dfrac{\pi}{2},\pi\right)$，求 $\cos\alpha$ 和 $\tan\alpha$。

由平方关系，$|\cos\alpha|=\sqrt{1-\frac9{25}}=\frac45$。$\alpha$ 在第二象限，余弦为负，所以

$$
\cos\alpha=-\frac45,\qquad
\tan\alpha=\frac{\sin\alpha}{\cos\alpha}=-\frac34.
$$

**例 2** 已知 $\tan\alpha=2$，求 $\dfrac{\sin\alpha+\cos\alpha}{\sin\alpha-\cos\alpha}$。

因为 $\tan\alpha$ 有意义，所以 $\cos\alpha\ne0$。把分子分母同时除以 $\cos\alpha$，把正弦、余弦全部换成正切：

$$
\frac{\sin\alpha+\cos\alpha}{\sin\alpha-\cos\alpha}
=\frac{\tan\alpha+1}{\tan\alpha-1}
=\frac{2+1}{2-1}=3.
$$

这种“**齐次分式上下同除余弦的幂，化成正切**”的办法，后面还会反复用。注意它不是万能：分子分母每一项的次数要齐，而且必须先用条件确认 $\cos\alpha\ne0$。

### 1.3 诱导公式：把任意角拉回熟悉的范围

诱导公式不是二三十条新公式，而是单位圆上的几种对称和旋转。先看关于坐标轴和原点的对称：

$$
\begin{aligned}
\sin(-\alpha)&=-\sin\alpha, & \cos(-\alpha)&=\cos\alpha,\\
\sin(\pi-\alpha)&=\sin\alpha, & \cos(\pi-\alpha)&=-\cos\alpha,\\
\sin(\pi+\alpha)&=-\sin\alpha, & \cos(\pi+\alpha)&=-\cos\alpha.
\end{aligned}
$$

再加上转 $k$ 圈回到原点，就是

$$
\sin(\alpha+2k\pi)=\sin\alpha,\qquad
\cos(\alpha+2k\pi)=\cos\alpha,\qquad k\in\mathbb Z.
$$

正切另有周期 $\pi$：$\tan(\alpha+k\pi)=\tan\alpha$，前提是正切有意义。其他正切公式都可以由 $\tan=\frac{\sin}{\cos}$ 自己推。

再看把角旋转 $90^\circ$：在单位圆上，点 $(x,y)$ 逆时针转 $\frac\pi2$ 后变成 $(-y,x)$，于是

$$
\begin{aligned}
\sin\left(\frac\pi2+\alpha\right)&=\cos\alpha,
& \cos\left(\frac\pi2+\alpha\right)&=-\sin\alpha,\\
\sin\left(\frac\pi2-\alpha\right)&=\cos\alpha,
& \cos\left(\frac\pi2-\alpha\right)&=\sin\alpha.
\end{aligned}
$$

“$\frac{3\pi}{2}\pm\alpha$”不必另背，把它写成 $\pi+(\frac\pi2\pm\alpha)$，再用一次符号变化即可。

> **口诀“奇变偶不变，符号看象限”**：把角写成 $k\cdot\frac\pi2\pm\alpha$。$k$ 为奇数时，正弦变余弦、余弦变正弦；$k$ 为偶数时名字不变。再把 $\alpha$ 暂时看成锐角，原角落在哪个象限，就取原函数在那个象限的符号。它是记忆工具，不是证明。

**例 3** 求 $\cos\left(-\dfrac{17\pi}{3}\right)$。

给角加上 $6\pi=\frac{18\pi}{3}$，不改变余弦值：

$$
\cos\left(-\frac{17\pi}{3}\right)
=\cos\left(-\frac{17\pi}{3}+6\pi\right)
=\cos\frac\pi3=\frac12.
$$

**例 4** 已知 $\sin\left(\dfrac\pi3-\alpha\right)=\dfrac13$，求 $\cos\left(\dfrac\pi6+\alpha\right)$。

不要硬把 $\alpha$ 求出来。注意两个角之和是 $\frac\pi2$：

$$
\frac\pi6+\alpha=\frac\pi2-\left(\frac\pi3-\alpha\right).
$$

用 $\cos\left(\frac\pi2-x\right)=\sin x$，立刻得到

$$
\cos\left(\frac\pi6+\alpha\right)=\frac13.
$$

**见到互余、互补的角，先看它们能不能凑成 $\frac\pi2$ 或 $\pi$**，通常比展开更快。

### 1.4 两角和与差：所有进阶公式的总开关

最核心的一组公式是：

$$
\begin{aligned}
\sin(\alpha\pm\beta)&=\sin\alpha\cos\beta\pm\cos\alpha\sin\beta,\\
\cos(\alpha\pm\beta)&=\cos\alpha\cos\beta\mp\sin\alpha\sin\beta,\\
\tan(\alpha\pm\beta)&=\frac{\tan\alpha\pm\tan\beta}{1\mp\tan\alpha\tan\beta}.
\end{aligned}
$$

上面两组的符号是“同号”和“反号”：正弦跟着中间的符号走，余弦和它相反。正切则由 $\tan=\frac{\sin}{\cos}$ 得来：分子分母同除以 $\cos\alpha\cos\beta$，就得到正切公式；要求各个正切及分母 $1\mp\tan\alpha\tan\beta$ 都有意义。

**为什么余弦差公式成立？** 取单位圆上的两个向量

$$
\vec u=(\cos\alpha,\sin\alpha),\qquad \vec v=(\cos\beta,\sin\beta).
$$

数量积既等于坐标乘积之和，也等于模长乘夹角余弦：

$$
\cos\alpha\cos\beta+\sin\alpha\sin\beta
=\vec u\cdot\vec v
=\cos(\alpha-\beta).
$$

把 $\beta$ 换成 $-\beta$ 得余弦和；正弦和可以由 $\sin x=\cos(\frac\pi2-x)$ 与余弦差公式推出。公式不是天上掉下来的，来源就是圆。

**例 5** 求 $\sin15^\circ$、$\cos15^\circ$ 和 $\tan15^\circ$。

把 $15^\circ$ 看成 $45^\circ-30^\circ$，代入公式：

$$
\sin15^\circ=\sin(45^\circ-30^\circ)=\frac{\sqrt6-\sqrt2}{4},
$$

$$
\cos15^\circ=\cos(45^\circ-30^\circ)=\frac{\sqrt6+\sqrt2}{4}.
$$

正切用差角公式：

$$
\tan15^\circ=\frac{1-\frac{\sqrt3}{3}}{1+\frac{\sqrt3}{3}}
=2-\sqrt3.
$$

**例 6** 已知 $\alpha$ 在第二象限，$\sin\alpha=\frac35$；$\beta$ 在第三象限，$\cos\beta=-\frac5{13}$。求 $\sin(\alpha+\beta)$。

先补出同一个角的正弦和余弦：$\cos\alpha=-\frac45$，$\sin\beta=-\frac{12}{13}$。代入正弦和角公式：

$$
\begin{aligned}
\sin(\alpha+\beta)
&=\sin\alpha\cos\beta+\cos\alpha\sin\beta\\
&=\frac35\cdot\left(-\frac5{13}\right)+\left(-\frac45\right)\cdot\left(-\frac{12}{13}\right)
=\frac{33}{65}.
\end{aligned}
$$

做和差角求值，**先根据区间补符号，再代入公式**；不要一上来只看数值，把象限丢了。

### 基础篇练习（第 1–8 题）

1. 已知 $\cos\alpha=-\frac35$，且 $\alpha\in\left(\frac\pi2,\pi\right)$，求 $\sin\alpha$ 和 $\tan\alpha$。
2. 计算 $\cos\left(-\frac{17\pi}{3}\right)+\tan\frac{7\pi}{4}$。
3. 在表达式有意义时，化简 $\dfrac{\sin(\pi+\alpha)\cos(-\alpha)}{\tan(\pi-\alpha)}$。
4. 计算 $\sin75^\circ\cos15^\circ-\cos75^\circ\sin15^\circ$。
5. 已知 $\tan\theta=3$，求 $\dfrac{2\sin\theta-\cos\theta}{\sin\theta+3\cos\theta}$。
6. 已知 $\sin\theta+\cos\theta=\frac12$，求 $\sin2\theta$。
7. 化简 $\sqrt{1-\sin^2\theta}$，其中 $\theta\in\left(\frac{3\pi}{2},2\pi\right)$。
8. 已知 $\sin\left(\frac\pi6-\alpha\right)=\frac14$，求 $\cos\left(\frac\pi3+\alpha\right)$。

## 进阶篇 · 常用变形：倍角、降幂、半角、辅助角、积与和

### 2.1 二倍角：在和中令 $\beta=\alpha$

把两角和公式里的 $\beta$ 换成 $\alpha$，立刻得到

$$
\sin2\alpha=2\sin\alpha\cos\alpha,
$$

$$
\cos2\alpha=\cos^2\alpha-\sin^2\alpha
=2\cos^2\alpha-1
=1-2\sin^2\alpha,
$$

$$
\tan2\alpha=\frac{2\tan\alpha}{1-\tan^2\alpha}.
$$

余弦的三个样子必须都认识：有 $\sin\alpha$ 或 $\cos\alpha$ 的平方时，选能配成套的那一个。例如已知 $\sin\alpha$，用 $1-2\sin^2\alpha$；已知 $\cos\alpha$，用 $2\cos^2\alpha-1$；两种都知道，就用平方差。

**例 7** 已知 $\cos\alpha=-\frac35$，且 $\alpha\in\left(\frac\pi2,\pi\right)$，求 $\sin2\alpha$、$\cos2\alpha$、$\tan2\alpha$。

$\alpha$ 在第二象限，$\sin\alpha=\frac45$。于是

$$
\sin2\alpha=2\cdot\frac45\cdot\left(-\frac35\right)=-\frac{24}{25},
$$

$$
\cos2\alpha=\cos^2\alpha-\sin^2\alpha=\frac9{25}-\frac{16}{25}=-\frac7{25},
$$

$$
\tan2\alpha=\frac{\sin2\alpha}{\cos2\alpha}=\frac{24}{7}.
$$

也可以用 $\tan2\alpha$ 的公式验证：$\tan\alpha=-\frac43$，代入同样得到 $\frac{24}{7}$。

### 2.2 降幂与升幂：交换“角”和“次数”

把余弦倍角公式反过来用：

$$
\sin^2\alpha=\frac{1-\cos2\alpha}{2},\qquad
\cos^2\alpha=\frac{1+\cos2\alpha}{2}.
$$

于是

$$
\sin\alpha\cos\alpha=\frac12\sin2\alpha,
$$

以及

$$
1+\cos2\alpha=2\cos^2\alpha,\qquad
1-\cos2\alpha=2\sin^2\alpha.
$$

这组变形的心法是：**平方多、角度小，就想降幂；出现 $1\pm\cos2\alpha$，就想升幂或凑完全平方。** 降幂不是让问题变复杂，而是把平方干掉，把角升成统一的 $2\alpha$，之后常常正好接辅助角。

**例 8** 已知 $\cos2\alpha=\frac13$，求 $\sin^4\alpha+\cos^4\alpha$。

配方并凑出 $\sin2\alpha$：

$$
\begin{aligned}
\sin^4\alpha+\cos^4\alpha
&=(\sin^2\alpha+\cos^2\alpha)^2-2\sin^2\alpha\cos^2\alpha\\
&=1-\frac12\sin^22\alpha.
\end{aligned}
$$

由 $\sin^22\alpha=1-\cos^22\alpha=1-\frac19=\frac89$，得到

$$
\sin^4\alpha+\cos^4\alpha=1-\frac12\cdot\frac89=\frac59.
$$

### 2.3 半角：先确定正负，再开根

在降幂公式中把 $\alpha$ 换成 $\frac\alpha2$，开平方得

$$
\sin\frac\alpha2=\pm\sqrt{\frac{1-\cos\alpha}{2}},\qquad
\cos\frac\alpha2=\pm\sqrt{\frac{1+\cos\alpha}{2}}.
$$

这里的正负号**不是任选，也不是看见什么取什么**：先由 $\alpha$ 的范围求出 $\frac\alpha2$ 所在象限，再决定符号。

正切有更好用的形式，不用单独讨论正负：

$$
\tan\frac\alpha2
=\frac{\sin\alpha}{1+\cos\alpha}
=\frac{1-\cos\alpha}{\sin\alpha},
$$

只要相应的分母不为零。由 $\tan^2\frac\alpha2=\frac{1-\cos\alpha}{1+\cos\alpha}$ 也能看出，它等价于上面半角公式的商。

**例 9** 已知 $\cos\alpha=-\frac35$，且 $\alpha\in\left(\frac\pi2,\pi\right)$，求 $\sin\frac\alpha2$、$\cos\frac\alpha2$、$\tan\frac\alpha2$。

此时 $\sin\alpha=\frac45$，并且 $\frac\alpha2\in\left(\frac\pi4,\frac\pi2\right)$，半角在第一象限，正弦余弦都为正。因此

$$
\sin\frac\alpha2=\sqrt{\frac{1-\cos\alpha}{2}}
=\sqrt{\frac{1+\frac35}{2}}
=\frac{2\sqrt5}{5},
$$

$$
\cos\frac\alpha2=\sqrt{\frac{1+\cos\alpha}{2}}
=\sqrt{\frac{1-\frac35}{2}}
=\frac{\sqrt5}{5},
$$

$$
\tan\frac\alpha2=\frac{\sin\frac\alpha2}{\cos\frac\alpha2}=2.
$$

最后一行也可以用不含根号的正切半角公式算：$\frac{\sin\alpha}{1+\cos\alpha}=\frac{4/5}{2/5}=2$。

### 2.4 万能公式：把三角问题变成代数

令

$$
t=\tan\frac\alpha2.
$$

把 $\sin\alpha$、$\cos\alpha$ 用二倍角打开，再把分母 $\sin^2\frac\alpha2+\cos^2\frac\alpha2=1$ 同除以 $\cos^2\frac\alpha2$，就可以统一表示成 $t$ 的有理式：

$$
\sin\alpha=\frac{2t}{1+t^2},\qquad
\cos\alpha=\frac{1-t^2}{1+t^2},\qquad
\tan\alpha=\frac{2t}{1-t^2}.
$$

太精妙的名字叫“万能”，但它不包打天下：$t$ 不存在时不能代入；$\tan\alpha$ 的式子还要求 $t^2\ne1$。它真正的价值，是把诸如“已知 $\tan\frac\alpha2$ 求 $\sin\alpha,\cos\alpha$”的题，变成只需要做代数。

**例 10** 已知 $\tan\frac\alpha2=\frac12$，求 $\sin\alpha$、$\cos\alpha$、$\tan\alpha$。

令 $t=\frac12$，则 $t^2=\frac14$，代入：

$$
\sin\alpha=\frac{2\cdot\frac12}{1+\frac14}=\frac45,\qquad
\cos\alpha=\frac{1-\frac14}{1+\frac14}=\frac35,
$$

$$
\tan\alpha=\frac{2\cdot\frac12}{1-\frac14}=\frac43.
$$

### 2.5 辅助角：把“正弦加余弦”合成一个波

同频率的正弦、余弦放在一起，可以合成一个振幅和初相都改变的正弦：

$$
a\sin x+b\cos x=\sqrt{a^2+b^2}\,\sin(x+\varphi),
$$

其中 $a,b$ 不同时为零，$\varphi$ 满足

$$
\cos\varphi=\frac{a}{\sqrt{a^2+b^2}},\qquad
\sin\varphi=\frac{b}{\sqrt{a^2+b^2}}.
$$

$\varphi$ 的象限由 $a,b$ 的符号共同决定，不是永远取 $\frac\pi4$。记 $R=\sqrt{a^2+b^2}$，那么整个函数的值域是 $[-R,R]$，最大值为 $R$，最小值为 $-R$。

几个高频到应当一眼认出的特例：

$$
\sin x\pm\cos x=\sqrt2\sin\left(x\pm\frac\pi4\right),
$$

$$
\sqrt3\sin x\pm\cos x=2\sin\left(x\pm\frac\pi6\right),
$$

$$
\sin x\pm\sqrt3\cos x=2\sin\left(x\pm\frac\pi3\right).
$$

**例 11** 求 $f(x)=\sin^2x+\sqrt3\sin x\cos x$ 的最大值、最小值和值域。

先降幂，再用辅助角：

$$
\begin{aligned}
f(x)
&=\frac{1-\cos2x}{2}+\frac{\sqrt3}{2}\sin2x\\
&=\frac12+\frac{\sqrt3}{2}\sin2x-\frac12\cos2x\\
&=\frac12+\sin\left(2x-\frac\pi6\right).
\end{aligned}
$$

正弦的取值范围是 $[-1,1]$，所以 $f(x)$ 的值域是 $\left[-\frac12,\frac32\right]$。最大值 $\frac32$ 在 $2x-\frac\pi6=\frac\pi2+2k\pi$，即 $x=\frac\pi3+k\pi$ 时取得；最小值 $-\frac12$ 在 $x=-\frac\pi6+k\pi$ 时取得。

**例 12** 解方程 $\sin x+\sqrt3\cos x=1$，其中 $x\in[0,2\pi)$。

左边合成得 $2\sin\left(x+\frac\pi3\right)$，原方程即

$$
\sin\left(x+\frac\pi3\right)=\frac12.
$$

因为 $x\in[0,2\pi)$，所以 $x+\frac\pi3\in\left[\frac\pi3,\frac{7\pi}3\right)$。在这个范围内满足正弦等于 $\frac12$ 的角是 $\frac{5\pi}6$ 和 $\frac{13\pi}6$。因此

$$
x=\frac\pi2\quad\text{或}\quad x=\frac{11\pi}6.
$$

解三角方程时，换元以后一定要同步换范围，最后再解回原变量；漏掉范围最容易丢解或收进增根。

### 2.6 积化和差与和差化积：在乘法、加法之间换挡

由两角和与差的正弦、余弦公式相加或相减，可以得到四组积化和差：

$$
\begin{aligned}
\sin A\cos B&=\frac12\left[\sin(A+B)+\sin(A-B)\right],\\
\cos A\sin B&=\frac12\left[\sin(A+B)-\sin(A-B)\right],\\
\cos A\cos B&=\frac12\left[\cos(A+B)+\cos(A-B)\right],\\
\sin A\sin B&=-\frac12\left[\cos(A+B)-\cos(A-B)\right].
\end{aligned}
$$

把 $A,B$ 改写成“平均角”和“半差角”，就得到相反方向的和差化积。令 $u=A+B,\ v=A-B$，则 $A=\frac{u+v}{2}$、$B=\frac{u-v}{2}$：

$$
\begin{aligned}
\sin u+\sin v&=2\sin\frac{u+v}{2}\cos\frac{u-v}{2},\\
\sin u-\sin v&=2\cos\frac{u+v}{2}\sin\frac{u-v}{2},\\
\cos u+\cos v&=2\cos\frac{u+v}{2}\cos\frac{u-v}{2},\\
\cos u-\cos v&=-2\sin\frac{u+v}{2}\sin\frac{u-v}{2}.
\end{aligned}
$$

最后一条的负号最容易丢：$\cos A-\cos B=-2\sin\frac{A+B}{2}\sin\frac{A-B}{2}$。如果记性不牢，就现场把右边展开；比背错符号可靠得多。

**看到同频的正弦、余弦相加，可以化和差为乘积，方便因式分解或判断零点。** 例 19 就是这种用法。

**例 13** 求 $\cos20^\circ\cos40^\circ\cos80^\circ$。

先对后两个的乘积用积化和差：

$$
\cos40^\circ\cos80^\circ
=\frac12\left[\cos120^\circ+\cos(-40^\circ)\right]
=-\frac14+\frac12\cos40^\circ.
$$

再乘 $\cos20^\circ$：

$$
\begin{aligned}
\cos20^\circ\cos40^\circ\cos80^\circ
&=-\frac14\cos20^\circ+\frac12\cos20^\circ\cos40^\circ\\
&=-\frac14\cos20^\circ+\frac14\left(\cos60^\circ+\cos20^\circ\right)\\
&=\frac18.
\end{aligned}
$$

这里第二次用 $\cos20^\circ\cos40^\circ=\frac12[\cos60^\circ+\cos(-20^\circ)]$。看起来绕了一圈，最后恰恰把 $\cos20^\circ$ 消掉了。

### 进阶篇练习（第 9–16 题）

9. 已知 $\sin\theta-\cos\theta=\frac13$，求 $\sin2\theta$。
10. 已知 $\sin\alpha=\frac35$，且 $\alpha\in\left(\frac\pi2,\pi\right)$，求 $\sin\frac\alpha2$、$\cos\frac\alpha2$、$\tan\frac\alpha2$。
11. 已知 $\tan\frac\alpha2=\frac13$，求 $\sin\alpha$、$\cos\alpha$、$\tan\alpha$。
12. 把 $\sqrt3\sin x+\cos x$ 写成 $R\sin(x+\varphi)$ 的形式（$R>0$），并求它的最大值。
13. 计算 $\cos^2\frac\pi8-\sin^2\frac\pi8$。
14. 求 $\sin20^\circ\sin40^\circ\sin80^\circ$。
15. 在分式有意义时，化简 $\dfrac{\sin x+\sin y}{\cos x+\cos y}$。
16. 在 $[0,2\pi)$ 内解方程 $\sqrt3\sin x-\cos x=1$。

## 入土篇 · 高次、条件、三角形与综合变换

### 3.1 三倍角：二倍角再用一次和角

在 $\sin(2\theta+\theta)$ 和 $\cos(2\theta+\theta)$ 中展开，并用二倍角化简，可得

$$
\sin3\theta=3\sin\theta-4\sin^3\theta,
$$

$$
\cos3\theta=4\cos^3\theta-3\cos\theta,
$$

$$
\tan3\theta=\frac{3\tan\theta-\tan^3\theta}{1-3\tan^2\theta},
$$

最后一个要求各正切及分母有意义。由前两个反过来，还可以把立方降成一次角：

$$
\sin^3\theta=\frac{3\sin\theta-\sin3\theta}{4},\qquad
\cos^3\theta=\frac{3\cos\theta+\cos3\theta}{4}.
$$

记忆时抓住结构：正弦三倍角是“$3$ 倍正弦减 $4$ 倍立方”，余弦三倍角是“$4$ 倍立方减 $3$ 倍余弦”，刚好相反。

**例 14** 已知 $\cos\theta=\frac13$，求 $\cos3\theta$。

直接代入余弦三倍角公式：

$$
\cos3\theta=4\cos^3\theta-3\cos\theta
=4\cdot\frac1{27}-1=-\frac{23}{27}.
$$

不用先求 $\theta$ 是多少，更不用求 $\sin\theta$。

> 一个漂亮但选读的推论：由三倍角公式可以证明
> $$\sin\theta\sin\left(\frac\pi3-\theta\right)\sin\left(\frac\pi3+\theta\right)=\frac14\sin3\theta.$$
> 类似地，$\cos\theta\cos\left(\frac\pi3-\theta\right)\cos\left(\frac\pi3+\theta\right)=\frac14\cos3\theta$。它把三个成等差数列的角之积变成了单个三倍角。

### 3.2 高次对称式与“和、积”换元

遇到 $\sin^n\theta+\cos^n\theta$ 且 $n$ 是偶数，通常先把它写成 $\sin^2\theta\cos^2\theta=\frac14\sin^22\theta$ 的形式，再用降幂。两条值得会的结论是

$$
\sin^4\theta+\cos^4\theta
=1-2\sin^2\theta\cos^2\theta
=\frac34+\frac14\cos4\theta,
$$

$$
\sin^6\theta+\cos^6\theta
=1-3\sin^2\theta\cos^2\theta
=\frac58+\frac38\cos4\theta.
$$

不需要把两个最后形式硬背下来，知道从 $(\sin^2+\cos^2)^2$ 和立方和公式推就可以。

另一个好用视角，是注意 $\sin\theta$ 与 $\cos\theta$ 在对称式中经常以和、积一起出现。令

$$
p=\sin\theta+\cos\theta,\qquad q=\sin\theta\cos\theta.
$$

那么

$$
p^2=1+2q,\qquad (\sin\theta-\cos\theta)^2=1-2q,
$$

并且

$$
\sin^3\theta+\cos^3\theta
=(\sin\theta+\cos\theta)(\sin^2\theta-\sin\theta\cos\theta+\cos^2\theta)
=p(1-q).
$$

只要题目给的是关于 $\sin\theta,\cos\theta$ 的对称式，就可以优先考虑用 $p,q$ 做换元；注意 $p\in[-\sqrt2,\sqrt2]$，有时还能反过来限制角度或判断取舍。

**例 15** 已知 $\sin\theta+\cos\theta=\frac12$，求 $\sin^3\theta+\cos^3\theta$。

这里 $p=\frac12$，由 $p^2=1+2q$ 得到

$$
q=\frac{p^2-1}{2}=\frac{\frac14-1}{2}=-\frac38.
$$

于是

$$
\sin^3\theta+\cos^3\theta=p(1-q)
=\frac12\left(1+\frac38\right)=\frac{11}{16}.
$$

### 3.3 条件恒等式：符号、齐次、对称是三把钥匙

条件恒等式和普通化简的区别是：题目额外给了一个关系，例如角在哪个区间、$\tan\alpha$ 等于多少、$\sin\theta+\cos\theta$ 等于多少。不要急着把所有条件都求成具体角，而要看**哪一个关系能直接消掉平方、替换结构或确定符号**。

- **给区间，先定符号。** 平方会抹掉正负，开方时必须靠角所在象限决定。
- **给正切，考虑弦化切。** 关于正弦、余弦的齐次分式，上下同除余弦的最高次，就能全部化成 $\tan\alpha$。
- **给和或差，优先平方。** $(\sin\theta\pm\cos\theta)^2=1\pm\sin2\theta$ 把角的差变成了倍角，也同时给出乘积 $\sin\theta\cos\theta$。

**例 16** 已知 $\sin\theta+\cos\theta=\frac15$，且 $\theta\in(0,\pi)$，求 $\sin\theta-\cos\theta$ 和 $\tan\theta$。

两边平方：

$$
1+2\sin\theta\cos\theta=\frac1{25}
\quad\Longrightarrow\quad
2\sin\theta\cos\theta=-\frac{24}{25}.
$$

于是

$$
(\sin\theta-\cos\theta)^2
=1-2\sin\theta\cos\theta
=1+\frac{24}{25}=\frac{49}{25}.
$$

所以 $\sin\theta-\cos\theta=\pm\frac75$。还差最后一步判断符号：因为 $\theta\in(0,\pi)$，所以 $\sin\theta>0$；又由 $\sin\theta\cos\theta<0$ 知 $\cos\theta<0$。因此 $\sin\theta-\cos\theta>0$，只能取 $\frac75$。

联立 $\sin\theta+\cos\theta=\frac15$ 和 $\sin\theta-\cos\theta=\frac75$，解得

$$
\sin\theta=\frac45,\qquad \cos\theta=-\frac35,\qquad
\tan\theta=-\frac43.
$$

如果漏掉象限，只写一个 $\pm$，这道题就只做对了一半。

### 3.4 三角形里的恒等变换

在 $\triangle ABC$ 中，$A+B+C=\pi$。所以

$$
\sin(A+B)=\sin C,\qquad
\cos(A+B)=-\cos C,
$$

$$
\sin\frac{A+B}{2}=\cos\frac C2,\qquad
\cos\frac{A+B}{2}=\sin\frac C2.
$$

还能推出一个常考结论：当 $\tan A,\tan B,\tan C$ 都有意义时，

$$
\tan A+\tan B+\tan C=\tan A\tan B\tan C.
$$

推导也不难。由 $A+B=\pi-C$，得 $\tan C=-\tan(A+B)$。把正切和角公式代入并整理：

$$
\tan C=-\frac{\tan A+\tan B}{1-\tan A\tan B}
\quad\Longrightarrow\quad
\tan C(1-\tan A\tan B)=-(\tan A+\tan B),
$$

移项即得上面的等式。注意所有正切都要有意义；如果某个角是直角，它的正切不存在，就不能套用这条公式。

**例 17** 在 $\triangle ABC$ 中，已知 $\tan A=\frac12$、$\tan B=\frac13$，求 $\tan C$，并判断 $C$ 是什么角。

先用正切和角公式：

$$
\tan(A+B)=\frac{\frac12+\frac13}{1-\frac12\cdot\frac13}
=\frac{\frac56}{\frac56}=1.
$$

因为 $C=\pi-(A+B)$，所以

$$
\tan C=-\tan(A+B)=-1.
$$

又 $C\in(0,\pi)$，在这个范围内正切为 $-1$ 的角只有 $\frac{3\pi}{4}$，因此 $C$ 是钝角。（也可以直接说 $\tan C<0$ 且 $C$ 是三角形内角，所以 $C$ 为钝角。）

### 3.5 综合题：证明、求解和最容易踩的坑

综合变换没有固定顺序，但有一个很实用的检查顺序：

1. **看角。** 有和差角就展开，有倍角就统一成同一个角，出现互余互补就先凑成直角或平角。
2. **看名。** 正切麻烦就化成正弦、余弦；结构齐次就反过来化成正切。
3. **看次。** 有平方、有 $1\pm\cos2\theta$，就用降幂或升幂公式在平方与倍角之间转换；有 $1\pm\sin2\theta$，就注意 $(\sin\theta\pm\cos\theta)^2$。
4. **看结构。** 有没有 $1=\sin^2\theta+\cos^2\theta$ 可代换，有没有公因式或平方差可以分解，是否能把一边化成另一边。

证明题的常见路径有三条：从复杂的一边化到简单的一边；两边分别化简到同一个式子；作差后证明差为零。尽量不要一上来把两边交叉相乘，除非你能说明交叉相乘不改变等价性，并且分母不为零。

**例 18** 证明：在两边都有意义时，

$$
\frac{1+\sin2\theta}{\cos2\theta}
=\tan\left(\frac\pi4+\theta\right).
$$

左边分子用完全平方：

$$
1+\sin2\theta
=(\sin^2\theta+\cos^2\theta)+2\sin\theta\cos\theta
=(\sin\theta+\cos\theta)^2.
$$

分母用平方差：

$$
\cos2\theta=\cos^2\theta-\sin^2\theta
=(\cos\theta+\sin\theta)(\cos\theta-\sin\theta).
$$

在 $\cos2\theta\ne0$ 时，两个因子都不为零，可以约掉 $\sin\theta+\cos\theta$：

$$
\frac{1+\sin2\theta}{\cos2\theta}
=\frac{\sin\theta+\cos\theta}{\cos\theta-\sin\theta}.
$$

再用两角和公式的逆用：

$$
\sin\left(\frac\pi4+\theta\right)=\frac{\sin\theta+\cos\theta}{\sqrt2},
\qquad
\cos\left(\frac\pi4+\theta\right)=\frac{\cos\theta-\sin\theta}{\sqrt2}.
$$

两式相除正是右边。注意这里没有除以 $\cos\theta$，所以像 $\theta=\frac\pi2$ 这样 $\cos\theta=0$ 的点也不会被无故排除。证明恒等式要一直盯住“约掉的东西能不能为零”。

**例 19** 在 $[0,2\pi)$ 内解方程 $\sin x+\sin2x+\sin3x=0$。

不要把三个都展开成 $\sin x$ 再硬解。把首尾两个用和差化积：

$$
\sin x+\sin3x
=2\sin2x\cos x.
$$

原方程变成

$$
2\sin2x\cos x+\sin2x=0
\quad\Longrightarrow\quad
\sin2x\,(2\cos x+1)=0.
$$

第一部分 $\sin2x=0$，得到 $x=\frac{k\pi}{2}$。在 $[0,2\pi)$ 内为 $0,\frac\pi2,\pi,\frac{3\pi}{2}$。

第二部分 $\cos x=-\frac12$，在 $[0,2\pi)$ 内为 $\frac{2\pi}{3},\frac{4\pi}{3}$。

合起来，解是

$$
x\in\left\{0,\frac\pi2,\frac{2\pi}{3},\pi,\frac{4\pi}{3},\frac{3\pi}{2}\right\}.
$$

### 入土篇练习（第 17–24 题，基础巩固）

17. 把 $\sin^4x+\cos^4x$ 化成 $\cos4x$ 的一次式。
18. 把 $\sin^6x+\cos^6x$ 化成 $\cos4x$ 的一次式。
19. 已知 $\sin\theta+\cos\theta=\frac13$，求 $\sin\theta\cos\theta$ 与 $\sin^3\theta+\cos^3\theta$。
20. 在 $\triangle ABC$ 中，已知 $\tan A=\frac12$、$\tan B=\frac14$，求 $\tan C$，并判断 $C$ 是锐角还是钝角。
21. 已知 $\alpha+\beta=\frac\pi4$，且各正切有意义，证明 $(1+\tan\alpha)(1+\tan\beta)=2$。
22. 选做题（但值得做）：不用计算器，证明 $\sin18^\circ=\frac{\sqrt5-1}{4}$。
23. 已知 $\tan\alpha=2$，求 $\sin2\alpha$、$\cos2\alpha$、$\tan2\alpha$。
24. 在两边都有意义时，证明 $\dfrac{1-\cos2\theta}{\sin2\theta}=\tan\theta$。

## 压轴篇 · 十二道硬题：乘积、条件与范围

如果前面做得太顺，说明那 24 题只是热身。下面 12 题不再按单个公式排队：有的要把一长串乘积变成望远镜，有的要先造出一个恒等式，有的难在定义域和取等条件，还有的要把三角恒等式与整数条件联用。先独立做，卡住时只读题目的关键提示，再看末尾的完整解答。

### 压轴练习（第 25–36 题）

25. **嵌套乘积。** 对整数 $n\ge2$ 和 $\sin x\ne0$，证明

$$
\prod_{k=0}^{n-1}\cos(2^kx)
=\frac{\sin(2^nx)}{2^n\sin x}.
$$

由此求 $\displaystyle\prod_{k=0}^{4}\cos\frac{2^k\pi}{31}$ 的值。

26. **正弦求和。** 对正整数 $n$ 及 $x\notin2\pi\mathbb Z$，证明

$$
\sum_{k=1}^{n}\sin(kx)
=\frac{\sin\frac{nx}{2}\sin\frac{(n+1)x}{2}}{\sin\frac x2}.
$$

27. **带权正切和。** 在各项都有意义时，证明

$$
\sum_{k=0}^{n-1}2^k\tan(2^kx)
=\cot x-2^n\cot(2^nx).
$$

28. **七等分圆周。** 设 $\theta=\frac{2\pi}{7}$，不用数值近似，证明

$$
\cos\theta+\cos2\theta+\cos3\theta=-\frac12,
\qquad
\cos\theta\cos2\theta\cos3\theta=\frac18.
$$

29. **三个反正切。** 已知 $\alpha,\beta,\gamma\in\left(0,\frac\pi2\right)$，且

$$
\tan\alpha=\frac12,\qquad
\tan\beta=\frac15,\qquad
\tan\gamma=\frac18.
$$

证明 $\alpha+\beta+\gamma=\frac\pi4$。

30. **三角形余弦和的恒等式。** 设 $A,B,C$ 是一个非退化三角形的三个内角。证明

$$
\cos A+\cos B+\cos C
=1+4\sin\frac A2\sin\frac B2\sin\frac C2,
$$

并求 $\cos A+\cos B+\cos C$ 的最大值及取等条件。

31. **锐角三角形的正切和。** 在锐角三角形 $ABC$ 中，证明

$$
\tan A+\tan B+\tan C\ge3\sqrt3,
$$

并指出等号何时成立。

32. **半个直角。** 已知正数 $x,y,z$ 满足 $x+y+z=\frac\pi2$，求
    $\tan x\tan y\tan z$ 的最大值，并指出取等条件。

33. **带参数的方程。** 求所有实数 $a$，使方程

$$
\sin^4x+\cos^4x+a\sin x\cos x=0
$$

至少有一个实数解。

34. **先查定义域。** 在 $[0,\pi)$ 内，求出所有使下式有意义且成立的 $x$：

$$
\tan x+\tan2x+\tan3x
=\tan x\tan2x\tan3x.
$$

35. **隔三分之一的三个正切。** 在两边都有意义时，证明

$$
\tan x+\tan\left(x+\frac\pi3\right)+\tan\left(x+\frac{2\pi}3\right)
=3\tan3x.
$$

再求方程

$$
\tan x+\tan\left(x+\frac\pi3\right)+\tan\left(x+\frac{2\pi}3\right)=3
$$

在 $[0,\pi)$ 内的解。

36. **三角形里的整数条件。** 在 $\triangle ABC$ 中，$\tan A$、$\tan B$、$\tan C$ 都是正整数。求三个内角（从小到大写出）。

## 答案与解析

### 入门篇答案

**1.** 第二象限正弦为正，$\sin\alpha=\frac45$，$\tan\alpha=\frac{\sin\alpha}{\cos\alpha}=-\frac43$。

**2.** 第一项加 $6\pi$ 得 $\cos\frac\pi3=\frac12$；第二项 $\tan\frac{7\pi}4=\tan\left(-\frac\pi4\right)=-1$。所以原式 $=-\frac12$。

**3.** 分子 $\sin(\pi+\alpha)=-\sin\alpha$，$\cos(-\alpha)=\cos\alpha$；分母 $\tan(\pi-\alpha)=-\tan\alpha=-\frac{\sin\alpha}{\cos\alpha}$。在表达式有意义时约分得

$$
\frac{-\sin\alpha\cos\alpha}{-\sin\alpha/\cos\alpha}=\cos^2\alpha.
$$

**4.** 逆向识别正弦差角：

$$
\sin75^\circ\cos15^\circ-\cos75^\circ\sin15^\circ
=\sin(75^\circ-15^\circ)=\sin60^\circ=\frac{\sqrt3}{2}.
$$

**5.** 因为 $\tan\theta=3$，所以 $\cos\theta\ne0$。上下同除 $\cos\theta$：

$$
\frac{2\tan\theta-1}{\tan\theta+3}=\frac{2\cdot3-1}{3+3}=\frac56.
$$

**6.** 两边平方：

$$
1+2\sin\theta\cos\theta=\frac14
\quad\Longrightarrow\quad
\sin2\theta=-\frac34.
$$

**7.** $\sqrt{1-\sin^2\theta}=\sqrt{\cos^2\theta}=|\cos\theta|$。在第四象限余弦为正，所以结果是 $\cos\theta$，不能写成 $\pm\cos\theta$。

**8.** $\frac\pi3+\alpha=\frac\pi2-\left(\frac\pi6-\alpha\right)$，所以

$$
\cos\left(\frac\pi3+\alpha\right)
=\cos\left[\frac\pi2-\left(\frac\pi6-\alpha\right)\right]
=\sin\left(\frac\pi6-\alpha\right)=\frac14.
$$

### 进阶篇答案

**9.** 两边平方：

$$
1-2\sin\theta\cos\theta=1-\sin2\theta=\frac19
\quad\Longrightarrow\quad
\sin2\theta=\frac89.
$$

**10.** 第二象限余弦为负，$\cos\alpha=-\frac45$；且 $\frac\alpha2\in\left(\frac\pi4,\frac\pi2\right)$，所以两个半角的值都为正：

$$
\sin\frac\alpha2=\sqrt{\frac{1-\cos\alpha}{2}}=\frac{3\sqrt{10}}{10},
$$

$$
\cos\frac\alpha2=\sqrt{\frac{1+\cos\alpha}{2}}=\frac{\sqrt{10}}{10},\qquad
\tan\frac\alpha2=3.
$$

**11.** 令 $t=\frac13$，则 $t^2=\frac19$：

$$
\sin\alpha=\frac{2\cdot\frac13}{1+\frac19}=\frac35,\quad
\cos\alpha=\frac{1-\frac19}{1+\frac19}=\frac45,\quad
\tan\alpha=\frac{2\cdot\frac13}{1-\frac19}=\frac34.
$$

**12.** 这里 $a=\sqrt3$、$b=1$，$R=\sqrt{3+1}=2$，且 $\varphi=\frac\pi6$，因为 $2\sin\left(x+\frac\pi6\right)=2\sin x\cos\frac\pi6+2\cos x\sin\frac\pi6=\sqrt3\sin x+\cos x$。最大值是 $2$。

**13.** 这是余弦二倍角公式的右边：

$$
\cos^2\frac\pi8-\sin^2\frac\pi8
=\cos\frac\pi4=\frac{\sqrt2}{2}.
$$

**14.** 先用积化和差：

$$
\sin40^\circ\sin80^\circ
=\frac12[\cos40^\circ-\cos120^\circ]
=\frac12\left(\cos40^\circ+\frac12\right).
$$

再乘 $\sin20^\circ$：

$$
\begin{aligned}
\sin20^\circ\sin40^\circ\sin80^\circ
&=\frac12\sin20^\circ\cos40^\circ+\frac14\sin20^\circ\\
&=\frac14[\sin60^\circ+\sin(-20^\circ)]+\frac14\sin20^\circ\\
&=\frac{\sqrt3}{8}.
\end{aligned}
$$

**15.** 分子、分母分别和差化积：

$$
\sin x+\sin y=2\sin\frac{x+y}{2}\cos\frac{x-y}{2},
$$

$$
\cos x+\cos y=2\cos\frac{x+y}{2}\cos\frac{x-y}{2}.
$$

在分式有意义时，约去不为零的公共因子，得

$$
\frac{\sin x+\sin y}{\cos x+\cos y}
=\frac{\sin\frac{x+y}{2}}{\cos\frac{x+y}{2}}
=\tan\frac{x+y}{2}.
$$

**16.** 辅助角化简：

$$
\sqrt3\sin x-\cos x
=2\sin\left(x-\frac\pi6\right)=1
\quad\Longrightarrow\quad
\sin\left(x-\frac\pi6\right)=\frac12.
$$

因为 $x\in[0,2\pi)$，所以 $x-\frac\pi6\in\left[-\frac\pi6,\frac{11\pi}{6}\right)$。在其中满足条件的角是 $\frac\pi6$ 和 $\frac{5\pi}{6}$，于是 $x=\frac\pi3$ 或 $x=\pi$。代回原式可检验两者都成立。

### 入土篇答案

**17.** 用平方和公式展开：

$$
\begin{aligned}
\sin^4x+\cos^4x
&=1-2\sin^2x\cos^2x
=1-\frac12\sin^22x\\
&=1-\frac14(1-\cos4x)
=\frac34+\frac14\cos4x.
\end{aligned}
$$

**18.** 用立方和公式。设 $u=\sin^2x$、$v=\cos^2x$，则 $u+v=1$，于是

$$
\begin{aligned}
\sin^6x+\cos^6x
&=(u+v)^3-3uv(u+v)\\
&=1-3\sin^2x\cos^2x
=1-\frac34\sin^22x\\
&=\frac58+\frac38\cos4x.
\end{aligned}
$$

**19.** 由 $(\sin\theta+\cos\theta)^2=1+2\sin\theta\cos\theta=\frac19$，得

$$
\sin\theta\cos\theta=-\frac49.
$$

于是

$$
\sin^3\theta+\cos^3\theta
=(\sin\theta+\cos\theta)(1-\sin\theta\cos\theta)
=\frac13\left(1+\frac49\right)=\frac{13}{27}.
$$

**20.** 正切和角公式：

$$
\tan(A+B)=\frac{\frac12+\frac14}{1-\frac12\cdot\frac14}
=\frac{\frac34}{\frac78}=\frac67.
$$

$C=\pi-(A+B)$，所以 $\tan C=-\frac67$。因为 $C\in(0,\pi)$ 且正切为负，$C$ 在第二象限，是钝角。

**21.** 令 $a=\tan\alpha$、$b=\tan\beta$。由 $\alpha+\beta=\frac\pi4$ 得 $\tan(\alpha+\beta)=1$，代入和角公式：

$$
\frac{a+b}{1-ab}=1
\quad\Longrightarrow\quad
a+b=1-ab.
$$

因此

$$
(1+a)(1+b)=1+a+b+ab=1+(a+b)+ab=1+(1-ab)+ab=2.
$$

**22.** 设 $\theta=18^\circ$，$x=\sin18^\circ>0$。注意 $3\theta=54^\circ$，$2\theta=36^\circ$，二者互余，所以

$$
\cos36^\circ=\sin54^\circ=\sin3\theta.
$$

左边用余弦二倍角是 $1-2x^2$，右边用正弦三倍角是 $3x-4x^3$。于是

$$
1-2x^2=3x-4x^3
\quad\Longrightarrow\quad
4x^3-2x^2-3x+1=0.
$$

左边可以因式分解：

$$
(x-1)(4x^2+2x-1)=0.
$$

因为 $0<x<1$，$x\ne1$，所以 $4x^2+2x-1=0$，解得

$$
x=\frac{-1\pm\sqrt5}{4}.
$$

取正根，得 $\sin18^\circ=\frac{\sqrt5-1}{4}$。顺便还可以得到 $\cos36^\circ=1-2x^2=\frac{1+\sqrt5}{4}$。

**23.** 用正弦、余弦的二倍角以及 $\sin^2\alpha+\cos^2\alpha=1$，把分母看成 $1$ 再上下同除 $\cos^2\alpha$：

$$
\sin2\alpha=\frac{2\sin\alpha\cos\alpha}{1}
=\frac{2\tan\alpha}{1+\tan^2\alpha}
=\frac{4}{5}.
$$

同理

$$
\cos2\alpha=\frac{\cos^2\alpha-\sin^2\alpha}{1}
=\frac{1-\tan^2\alpha}{1+\tan^2\alpha}
=-\frac35.
$$

于是 $\tan2\alpha=\frac{\sin2\alpha}{\cos2\alpha}=-\frac43$。也可以直接把 $\tan\alpha=2$ 代入 $\frac{2\tan\alpha}{1-\tan^2\alpha}$，结果相同。

**24.** 左边分子分母分别用二倍角：

$$
1-\cos2\theta=2\sin^2\theta,\qquad
\sin2\theta=2\sin\theta\cos\theta.
$$

在分式有意义时 $\sin\theta\ne0$ 且 $\cos\theta\ne0$，可以约去 $2\sin\theta$：

$$
\frac{1-\cos2\theta}{\sin2\theta}
=\frac{2\sin^2\theta}{2\sin\theta\cos\theta}
=\frac{\sin\theta}{\cos\theta}
=\tan\theta.
$$

### 压轴篇答案

**25.** 反复使用 $\sin2u=2\sin u\cos u$：

$$
\begin{aligned}
\sin(2^nx)
&=2\sin(2^{n-1}x)\cos(2^{n-1}x)\\
&=2^2\sin(2^{n-2}x)\cos(2^{n-2}x)\cos(2^{n-1}x)\\
&=\cdots
=2^n\sin x\prod_{k=0}^{n-1}\cos(2^kx).
\end{aligned}
$$

因为 $\sin x\ne0$，两边同除即得所证等式。这个方法的本质是：每用一次二倍角，就从正弦里“拆出”一个余弦，再把高一级的正弦留下继续拆。

取 $n=5$、$x=\frac\pi{31}$，注意 $2^5x=\pi+\frac\pi{31}$：

$$
\prod_{k=0}^{4}\cos\frac{2^k\pi}{31}
=\frac{\sin\left(\pi+\frac\pi{31}\right)}
{2^5\sin\frac\pi{31}}
=-\frac1{32}.
$$

**26.** 两边都乘 $2\sin\frac x2$。由积化和差，

$$
2\sin\frac x2\sin(kx)
=\cos\frac{(2k-1)x}{2}-\cos\frac{(2k+1)x}{2}.
$$

令 $k=1,2,\ldots,n$ 后相加，中间项首尾相接抵消：

$$
\begin{aligned}
2\sin\frac x2\sum_{k=1}^{n}\sin(kx)
&=\cos\frac x2-\cos\frac{(2n+1)x}{2}\\
&=2\sin\frac{nx}{2}\sin\frac{(n+1)x}{2}.
\end{aligned}
$$

因为 $x\notin2\pi\mathbb Z$，所以 $\sin\frac x2\ne0$，同除即得。若 $x=2m\pi$，原式每一项都为 $0$，但右边分母为 $0$，必须单独处理。

**27.** 先拆开一个正切。设 $u$ 使各个式子有意义，则

$$
\begin{aligned}
\cot u-2\cot2u
&=\frac{\cos u}{\sin u}-\frac{2\cos2u}{\sin2u}\\
&=\frac{\cos^2u-\cos2u}{\sin u\cos u}
=\frac{\sin^2u}{\sin u\cos u}
=\tan u.
\end{aligned}
$$

令 $u=2^kx$，再乘 $2^k$，得到

$$
2^k\tan(2^kx)
=2^k\cot(2^kx)-2^{k+1}\cot(2^{k+1}x).
$$

对 $k=0,1,\ldots,n-1$ 求和，右边前一项的负号与下一项的正号相消：

$$
\sum_{k=0}^{n-1}2^k\tan(2^kx)
=\cot x-2^n\cot(2^nx).
$$

**28.** 记所求的余弦和为 $S$。用二倍角把相邻角接起来：

$$
2\sin\frac\theta2\cos(k\theta)
=\sin\frac{(2k+1)\theta}{2}-\sin\frac{(2k-1)\theta}{2}.
$$

对 $k=1,2,3$ 求和：

$$
\begin{aligned}
2\sin\frac\theta2\,S
&=\sin\frac{7\theta}{2}-\sin\frac\theta2\\
&=\sin\pi-\sin\frac\pi7=-\sin\frac\pi7.
\end{aligned}
$$

又 $2\sin\frac\theta2=2\sin\frac\pi7\ne0$，所以 $S=-\frac12$。

再看乘积。记 $P=\cos\theta\cos2\theta\cos3\theta$。因为

$$
\cos3\theta=\cos\frac{6\pi}{7}
=\cos\frac{8\pi}{7}=\cos4\theta,
$$

所以 $P=\cos\theta\cos2\theta\cos4\theta$。连用三次二倍角：

$$
\sin8\theta
=8\sin\theta\cos\theta\cos2\theta\cos4\theta.
$$

而 $8\theta=\frac{16\pi}{7}=2\pi+\theta$，故 $\sin8\theta=\sin\theta\ne0$。两边约去 $\sin\theta$，得 $P=\frac18$。

**29.** 先用两角和的正切公式算前两个角：

$$
\tan(\alpha+\beta)
=\frac{\frac12+\frac15}{1-\frac12\cdot\frac15}
=\frac{7/10}{9/10}
=\frac79.
$$

再加 $\gamma$：

$$
\tan(\alpha+\beta+\gamma)
=\frac{\frac79+\frac18}{1-\frac79\cdot\frac18}
=\frac{65/72}{65/72}
=1.
$$

三个角都在 $\left(0,\frac\pi2\right)$ 内，且它们的正切都小于 $1$，所以每个角都小于 $\frac\pi4$，从而

$$
0<\alpha+\beta+\gamma<\frac{3\pi}4.
$$

在这个范围内正切等于 $1$ 的角只能是 $\frac\pi4$，故所证成立。若只写“正切为 $1$，所以和为 $\frac\pi4$”，就漏掉了用范围排除 $\frac{5\pi}4$ 的一步。

**30.** 利用 $C=\pi-A-B$，有

$$
\begin{aligned}
\cos A+\cos B+\cos C
&=2\cos\frac{A+B}{2}\cos\frac{A-B}{2}+\cos C\\
&=2\sin\frac C2\cos\frac{A-B}{2}+1-2\sin^2\frac C2\\
&=1+2\sin\frac C2\left(\cos\frac{A-B}{2}-\sin\frac C2\right).
\end{aligned}
$$

由 $A+B=\pi-C$，

$$
\sin\frac C2=\cos\frac{A+B}{2}.
$$

于是

$$
\begin{aligned}
\cos\frac{A-B}{2}-\sin\frac C2
&=\cos\frac{A-B}{2}-\cos\frac{A+B}{2}\\
&=2\sin\frac A2\sin\frac B2.
\end{aligned}
$$

代回即得

$$
\cos A+\cos B+\cos C
=1+4\sin\frac A2\sin\frac B2\sin\frac C2.
$$

下面求最大值。令 $u=\frac A2$、$v=\frac B2$、$w=\frac C2$，则 $u+v+w=\frac\pi2$，且三者都在 $\left(0,\frac\pi2\right)$ 内。由积化和差，

$$
\begin{aligned}
\sin u\sin v
&=\frac12[\cos(u-v)-\cos(u+v)]\\
&=\frac12[\cos(u-v)-\sin w]
\le\frac{1-\sin w}{2}.
\end{aligned}
$$

两边乘正数 $\sin w$：

$$
\sin u\sin v\sin w
\le\frac{\sin w(1-\sin w)}2
\le\frac18.
$$

最后一步用了 $\sin w(1-\sin w)=\frac14-\left(\sin w-\frac12\right)^2\le\frac14$。所以原式不超过

$$
1+4\cdot\frac18=\frac32.
$$

等号要求 $\sin w=\frac12$、$w=\frac\pi6$，并且 $\cos(u-v)=1$ 即 $u=v$；于是 $u=v=w=\frac\pi6$。反过来，等边三角形确实取到 $\frac32$。因此最大值是 $\frac32$，当且仅当 $\triangle ABC$ 为等边三角形时取到。

**31.** 在锐角三角形中三个正切都为正，且由 $A+B+C=\pi$ 得

$$
\tan A+\tan B+\tan C=\tan A\tan B\tan C.
$$

记 $T$ 为左边的正切和，则 $T>0$，且 $T=\tan A\tan B\tan C$。由三元基本不等式，

$$
T\ge3\sqrt[3]{\tan A\tan B\tan C}=3T^{1/3}.
$$

两边除以正数 $T^{1/3}$，得到 $T^{2/3}\ge3$，即 $T\ge3\sqrt3$。等号当且仅当三个正切相等。在锐角范围内正切相同就是三个角相等，因此 $A=B=C=\frac\pi3$。所以最小值为 $3\sqrt3$，在等边三角形时取到。

**32.** 因为 $x,y,z\in\left(0,\frac\pi2\right)$，三个余弦都为正。展开 $\cos(x+y+z)$：

$$
\begin{aligned}
0=\cos(x+y+z)
&=\cos x\cos y\cos z\\
&\quad-\sin x\sin y\cos z-\sin x\cos y\sin z-\cos x\sin y\sin z.
\end{aligned}
$$

除以正数 $\cos x\cos y\cos z$，得

$$
\tan x\tan y+\tan y\tan z+\tan z\tan x=1.
$$

记 $a=\tan x$、$b=\tan y$、$c=\tan z$，则 $a,b,c>0$，且 $ab+bc+ca=1$。由三元基本不等式，

$$
\frac13=(ab+bc+ca)\cdot\frac13
\ge\sqrt[3]{(ab)(bc)(ca)}
=(abc)^{2/3}.
$$

因此

$$
abc\le\left(\frac13\right)^{3/2}=\frac1{3\sqrt3},
$$

等号当且仅当 $ab=bc=ca$，即 $a=b=c>0$；结合 $ab+bc+ca=1$ 得 $a=b=c=\frac1{\sqrt3}$，也就是 $x=y=z=\frac\pi6$。所以最大值是 $\frac1{3\sqrt3}$，在 $x=y=z=\frac\pi6$ 时取到。

**33.** 令 $t=\sin2x$，则 $t$ 可以取遍 $[-1,1]$。用二倍角，

$$
\sin^4x+\cos^4x
=1-\frac12\sin^22x=1-\frac{t^2}{2},
\qquad
\sin x\cos x=\frac t2.
$$

原方程化为

$$
1-\frac{t^2}{2}+\frac{at}{2}=0
\quad\Longleftrightarrow\quad
t^2-at-2=0.
$$

显然 $t=0$ 不是根。对 $t\ne0$，把方程写成

$$
a=\frac{t^2-2}{t}=t-\frac2t=:f(t).
$$

函数 $f$ 在 $[-1,0)$ 和 $(0,1]$ 上分别都严格递增（$f'(t)=1+\frac2{t^2}>0$）。因此：

- 在 $(0,1]$ 上，$f(t)$ 从 $0$ 右边的 $-\infty$ 增到 $f(1)=-1$，值域为 $(-\infty,-1]$；
- 在 $[-1,0)$ 上，$f(t)$ 从 $f(-1)=1$ 增到 $0$ 左边的 $+\infty$，值域为 $[1,+\infty)$。

又每个 $t\in[-1,1]$ 都等于某个 $\sin2x$，所以原方程有实根当且仅当

$$
a\in(-\infty,-1]\cup[1,+\infty).
$$

端点确实取到：$a=-1$ 时 $t=1$，$a=1$ 时 $t=-1$。

**34.** 记 $a=x$、$b=2x$、$c=3x$。在原式有意义时，$\cos a\cos b\cos c\ne0$，并且

$$
\sin(a+b+c)
=\cos a\cos b\cos c
\bigl(\tan a+\tan b+\tan c-\tan a\tan b\tan c\bigr).
$$

这里 $a+b+c=6x$，所以原方程等价于 $\sin6x=0$，即

$$
x=\frac{k\pi}{6},\qquad k\in\mathbb Z.
$$

但还必须排除使 $\tan x$、$\tan2x$ 或 $\tan3x$ 无意义的点，也就是某个余弦因子为零的点。在 $[0,\pi)$ 中只需检查 $k=0,1,2,3,4,5$：

- $k=0,2,4$ 时 $x=0,\frac\pi3,\frac{2\pi}3$，三个正切都有意义；
- $k=1,3,5$ 时 $x=\frac\pi6,\frac\pi2,\frac{5\pi}6$，分别有 $3x=\frac\pi2$、$x=\frac\pi2$、$3x=\frac{5\pi}2$，都要排除。

所以解集为

$$
\left\{0,\frac\pi3,\frac{2\pi}3\right\}.
$$

**35.** 在公共定义域内，令 $t=\tan x$。由正切的和角公式，

$$
\tan\left(x+\frac\pi3\right)=\frac{t+\sqrt3}{1-\sqrt3t},
\qquad
\tan\left(x+\frac{2\pi}3\right)=\frac{t-\sqrt3}{1+\sqrt3t}.
$$

三个正切相加，通分后分子为

$$
t(1-3t^2)+(t+\sqrt3)(1+\sqrt3t)+(t-\sqrt3)(1-\sqrt3t)
=9t-3t^3,
$$

分母为 $(1-\sqrt3t)(1+\sqrt3t)=1-3t^2$。于是

$$
\begin{aligned}
\tan x+\tan\left(x+\frac\pi3\right)+\tan\left(x+\frac{2\pi}3\right)
&=\frac{9t-3t^3}{1-3t^2}\\
&=3\cdot\frac{3t-t^3}{1-3t^2}
=3\tan3x.
\end{aligned}
$$

当右边有定义时 $\cos3x\ne0$，从而三个平移角的余弦也都不为零，上述推导的公共定义域条件满足。

解所给方程就等价于 $\tan3x=1$。因此

$$
3x=\frac\pi4+k\pi,
\qquad
x=\frac\pi{12}+\frac{k\pi}3.
$$

令 $0\le x<\pi$，得 $k=0,1,2$，所以

$$
x\in\left\{\frac\pi{12},\frac{5\pi}{12},\frac{3\pi}4\right\}.
$$

**36.** 三个正切都是正整数，所以三个角都落在 $\left(0,\frac\pi2\right)$ 内，三角形是锐角三角形。设

$$
x=\tan A,\qquad y=\tan B,\qquad z=\tan C,
$$

则 $x,y,z$ 为正整数。由三角形中的正切关系，

$$
x+y+z=xyz.
$$

不妨设 $x\le y\le z$。先证 $x=1$：若 $x\ge2$，则 $y,z\ge2$，有 $yz\ge4$、$xz\ge4$、$xy\ge4$，于是

$$
x+y+z\le\frac{xyz}{4}+\frac{xyz}{4}+\frac{xyz}{4}
=\frac34xyz<xyz,
$$

与 $x+y+z=xyz$ 矛盾。所以 $x=1$。

代回得 $yz=1+y+z$，移项并因式分解：

$$
(y-1)(z-1)=2.
$$

因为 $y\ge1$；若 $y=1$ 会得到 $z=1+1+z$，不可能，所以 $y\ge2$。同理 $z\ge2$，故 $y-1,z-1$ 都是正整数。由 $y\le z$，只能取

$$
y-1=1,\qquad z-1=2,
$$

即 $\{x,y,z\}=\{1,2,3\}$。

因此三个角为

$$
\frac\pi4,\quad\arctan2,\quad\arctan3
$$

（从小到大）。检验：$\tan(\arctan2+\arctan3)=\frac{2+3}{1-6}=-1$，而 $\arctan2,\arctan3\in\left(0,\frac\pi2\right)$，其和落在 $\left(\frac\pi2,\pi\right)$，故等于 $\frac{3\pi}4$；加上 $\frac\pi4$ 恰为 $\pi$。

---

学完以后，拿一张纸写下这三句话，再独立攻下上面任意一道压轴题，才算真正从“背公式”走到了“会用”：

- **角不同，先统一角**；常见的桥是 $\alpha+\beta$、$2\alpha$、$\frac\alpha2$ 和互余互补。
- **次数高，先降幂**；平方关系、二倍角、完全平方是最常见的三把刀。
- **有范围，先定符号**；开平方、切化弦、约分，每一步都别把定义域丢了。

剩下的，不是再多背一条公式，而是看到题目时知道先动哪一个角、哪一项、哪一个结构。
