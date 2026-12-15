import {
  Smartphone,
  Server,
  PanelsTopLeft,
  Box,
  Cloud,
  ShoppingBag,
  Globe,
  BookOpen,
  Terminal,
  Blocks,
} from "lucide-react";
export const groups = ["HalalScanner", "EasyMT", "Personal"];
export const repos = [
  [
    "Mobile",
    Smartphone,
    "#7357d6",
    "feat/scan-result",
    [
      "scan_result.dart",
      "product_card.dart",
      "scan_service.dart",
      "pubspec.yaml",
    ],
  ],
  [
    "Backend",
    Server,
    "#167f83",
    "feat/product-score",
    ["ProductService.cs", "ProductDto.cs", "ScoreTests.cs"],
  ],
  [
    "Dashboard",
    PanelsTopLeft,
    "#c57932",
    "main",
    ["Products.tsx", "routes.ts"],
  ],
  ["Shared", Box, "#5376b6", "develop", []],
  ["Infrastructure", Cloud, "#827993", "main", []],
  [
    "Marketplace",
    ShoppingBag,
    "#b75c89",
    "fix/checkout",
    ["Checkout.php", "order.php"],
  ],
  ["Dealer portal", Globe, "#5381b6", "develop", ["Dealer.php"]],
  ["Docs", BookOpen, "#46846f", "main", []],
  ["Dotfiles", Terminal, "#725f96", "main", [".zshrc"]],
  ["Playground", Blocks, "#bb704e", "main", ["App.tsx", "theme.css"]],
].map(([name, Icon, color, branch, files], id) => ({
  id,
  name,
  Icon,
  color,
  branch,
  group: id < 5 ? 0 : id < 8 ? 1 : 2,
  files: files.map((name, i) => ({ name, added: i === 2, checked: i !== 3 })),
}));
export const diffs = {
  "scan_result.dart": ` class ScanResult extends StatelessWidget {
   final Product product;
+  final bool showScore;
\x20
   const ScanResult({
     super.key,
     required this.product,
+    this.showScore = true,
   });
\x20
   @override
   Widget build(BuildContext context) {
-    return ProductCard(product);
+    return ProductCard(
+      product: product,
+      showScore: showScore,
+    );
   }
 }`,
  "ProductService.cs": ` public async Task<ProductDto> FindAsync(
     string barcode)
 {
     var item = await FindItem(barcode);
-    return Map(item);
+    var score = GetScore(item);
+
+    return new ProductDto {
+        Name = item.Name,
+        Score = score
+    };
 }
+
+private int GetScore(Product item)
+{
+    return item.Ingredients
+        .Count(x => x.IsVerified);
+}`,
  "ProductDto.cs":
    " public class ProductDto {\n+    public int Score { get; set; }\n }",
  "ScoreTests.cs":
    "+[Fact]\n+public void EmptyProductScoresZero() {\n+    Assert.Equal(0, GetScore(new Product()));\n+}",
  "product_card.dart":
    " class ProductCard extends StatelessWidget {\n+  final bool showScore;\n   final Product product;\n }",
  "scan_service.dart":
    "+class ScanService {\n+  final String barcode;\n+  ScanService(this.barcode);\n+}",
  "pubspec.yaml": " dependencies:\n-  camera: ^0.10.0\n+  camera: ^0.11.0",
  ".zshrc": "-export EDITOR=vim\n+export EDITOR=nvim",
  "theme.css": ":root {\n-  --gap: 8px;\n+  --gap: 12px;\n }",
};
export function patch(name) {
  return (
    diffs[name] ||
    (name.endsWith("php")
      ? ' public function index() {\n-    return view("index");\n+    return view("index", $data);\n }'
      : " export const settings = {\n-  pageSize: 10,\n+  pageSize: 25,\n };")
  );
}
export function initial(r) {
  return {
    ...r,
    mode: "Changes",
    file: 0,
    selected: 0,
    draft: "",
    history: [
      "Refine " + r.name.toLowerCase() + " defaults",
      "Update dependencies",
      "Add project configuration",
    ].map((title, i) => ({
      title,
      time: ["2h ago", "Yesterday", "Mon"][i],
      name: ["settings.json", "package.json", ".gitignore"][i],
      diff: [
        ' {\n-  "limit": 10\n+  "limit": 20\n }',
        ' {\n-  "version": "1.0.0"\n+  "version": "1.1.0"\n }',
        "+build/\n+.env",
      ][i],
    })),
  };
}
