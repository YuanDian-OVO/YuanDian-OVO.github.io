// One deterministic mismatch: the candidate forgets the final number.
export const stressExample = {
  generator: `#include <cstdint>
#include <cstdlib>
#include <iostream>
int main(int argc, char** argv) {
    if (argc != 2) return 1;
    std::uint32_t state = static_cast<std::uint32_t>(std::strtoull(argv[1], nullptr, 10));
    auto next = [&]() { state = state * 1664525u + 1013904223u; return state; };
    const int n = 3 + next() % 8;
    std::cout << n << char(10);
    for (int i = 0; i < n; ++i) std::cout << 1 + next() % 100 << (i + 1 == n ? char(10) : ' ');
}
`,
  reference: `#include <iostream>
int main() {
    int n; if (!(std::cin >> n)) return 1;
    long long sum = 0, x;
    for (int i = 0; i < n; ++i) { std::cin >> x; sum += x; }
    std::cout << sum << char(10);
}
`,
  candidate: `#include <iostream>
int main() {
    int n; if (!(std::cin >> n)) return 1;
    long long sum = 0, x;
    // Intentional bug: the last number is not added.
    for (int i = 0; i + 1 < n; ++i) { std::cin >> x; sum += x; }
    std::cout << sum << char(10);
}
`,
};
